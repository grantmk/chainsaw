// Store screenshots in a device frame (docs/adr/0046). The app's agent takes the screenshots; this
// puts each one in the newest frame react-mockframe draws (CSS, no Apple artwork), on the brand
// colour, at the exact size the store asks for, using a headless Chromium.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeviceNames, DeviceOptions, MockFrame, type DeviceName } from "react-mockframe";
import sharp from "sharp";
import type { Brand } from "./icons.ts";

/** What each store wants, and the frame that goes with it. */
export const SCREENSHOT_SIZES = {
  /** App Store, iPhone 6.9" (the one size Apple requires; it scales it for smaller iPhones). */
  "app-store-iphone": { width: 1320, height: 2868, scale: 3, device: "iPhone 18 Pro" },
  /** App Store, iPad 13" (required when the app runs on iPad). */
  "app-store-ipad": { width: 2064, height: 2752, scale: 2, device: "iPad Pro" },
  /** Google Play, phone (9:16). */
  "play-phone": { width: 1080, height: 1920, scale: 2.5, device: "Pixel 10" },
  /** Mac App Store (16:10). */
  "mac-app-store": { width: 2880, height: 1800, scale: 2, device: "MacBook Pro" },
} as const satisfies Record<
  string,
  { width: number; height: number; scale: number; device: DeviceName }
>;
export type ScreenshotSize = keyof typeof SCREENSHOT_SIZES;
export const SCREENSHOT_SIZE_NAMES = Object.keys(SCREENSHOT_SIZES) as ScreenshotSize[];

export interface FrameOptions {
  /** The screenshot, as the simulator, emulator or browser saved it. */
  screenshot: string;
  size: ScreenshotSize;
  brand: Brand;
  /** Overrides the size's usual device (any of react-mockframe's `DeviceNames`). */
  device?: DeviceName;
  /** One of the device's colours; its first by default. */
  color?: string;
  /** A short line above the device, in the brand's background colour. */
  caption?: string;
}

/**
 * Runs in the page: fits the frame in the space under the caption, with a margin. It measures
 * every part of the frame, since some (a laptop's base) sit outside the frame's own box.
 */
const FIT = `(() => {
  const stage = document.getElementById("stage");
  const device = document.getElementById("device");
  const room = stage.getBoundingClientRect();
  const parts = [device, ...device.querySelectorAll("*")].map((el) => el.getBoundingClientRect());
  const width = Math.max(...parts.map((r) => r.right)) - Math.min(...parts.map((r) => r.left));
  const height = Math.max(...parts.map((r) => r.bottom)) - Math.min(...parts.map((r) => r.top));
  const fit = Math.min((room.width * 0.88) / width, (room.height * 0.9) / height);
  device.style.transform = "scale(" + fit + ")";
})()`;

export function isDevice(name: string): name is DeviceName {
  return (DeviceNames as string[]).includes(name);
}

function escape(text: string): string {
  return text.replace(/[&<>"]/g, (c) => `&#${String(c.charCodeAt(0))};`);
}

/** The screenshot in its frame, as PNG bytes at the store's exact size. */
export async function frameScreenshot(options: FrameOptions): Promise<Buffer> {
  const size = SCREENSHOT_SIZES[options.size];
  const device = options.device ?? size.device;
  const colors: readonly string[] = DeviceOptions[device].colors;
  const color = options.color ?? colors[0];
  if (options.color && !colors.includes(options.color)) {
    throw new Error(`${device} comes in ${colors.join(", ")}, not ${options.color}.`);
  }
  const shot = await sharp(await readFile(options.screenshot))
    .png()
    .toBuffer();
  const src = `data:image/png;base64,${shot.toString("base64")}`;
  const frame = renderToStaticMarkup(
    createElement(
      MockFrame,
      // The package types `color` per device; the check above keeps it to that device's colours.
      { device, ...(color ? { color } : {}) } as Parameters<typeof MockFrame>[0],
      createElement("img", {
        src,
        alt: "",
        style: { width: "100%", height: "100%", objectFit: "cover", display: "block" },
      }),
    ),
  );
  const css = await readFile(
    createRequire(import.meta.url).resolve("react-mockframe/styles/mockframe.css"),
    "utf8",
  );
  const width = size.width / size.scale;
  const height = size.height / size.scale;
  const caption = options.caption ? `<h1 id="caption">${escape(options.caption)}</h1>` : "";
  const html = `<!doctype html><html><head><style>${css}
    html,body{margin:0;width:${String(width)}px;height:${String(height)}px;overflow:hidden}
    body{background:${options.brand.primary};display:flex;flex-direction:column;align-items:center;
      font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
    #caption{margin:0;padding:${String(height * 0.06)}px ${String(width * 0.08)}px 0;text-align:center;
      color:${options.brand.background};font-size:${String(Math.min(width, height) * 0.07)}px;line-height:1.15;font-weight:700}
    #stage{flex:1;width:100%;min-height:0;display:flex;align-items:center;justify-content:center}
    #device{transform-origin:center}
    </style></head><body>${caption}<div id="stage"><div id="device">${frame}</div></div></body></html>`;

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: size.scale,
    });
    await page.setContent(html, { waitUntil: "load" });
    await page.evaluate(FIT);
    return await page.screenshot({ type: "png" });
  } finally {
    await browser.close();
  }
}
