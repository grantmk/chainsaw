// `chainsaw icons`: the Look step's icons, for agents and scripts (docs/adr/0045).
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { AppConfig } from "@chainsaw/config";
import { repoRoot } from "../git.ts";
import { DeviceNames } from "react-mockframe";
import { frameScreenshot, isDevice, SCREENSHOT_SIZE_NAMES } from "./frame.ts";
import { makeIcons } from "./icons.ts";

export async function icons(cwd: string): Promise<void> {
  const root = await repoRoot(cwd);
  const { default: config } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as { default: AppConfig };
  const written = await makeIcons(root, config.brand);
  console.log(`✔ Made ${String(written.length)} icons from the app's picture.`);
}

/** `chainsaw frame`: store screenshots in the newest device frame, at the store's size. */
export async function frame(
  cwd: string,
  screenshots: string[],
  opts: { size: string; device?: string; color?: string; caption?: string; out?: string },
): Promise<void> {
  const size = SCREENSHOT_SIZE_NAMES.find((name) => name === opts.size);
  if (!size) throw new Error(`--size must be one of ${SCREENSHOT_SIZE_NAMES.join(", ")}.`);
  if (opts.device !== undefined && !isDevice(opts.device)) {
    throw new Error(`--device must be one of ${DeviceNames.join(", ")}.`);
  }
  const root = await repoRoot(cwd);
  const { default: config } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as { default: AppConfig };
  for (const screenshot of screenshots) {
    const png = await frameScreenshot({
      screenshot: resolve(cwd, screenshot),
      size,
      brand: config.brand,
      ...(opts.device !== undefined && isDevice(opts.device) ? { device: opts.device } : {}),
      ...(opts.color === undefined ? {} : { color: opts.color }),
      ...(opts.caption === undefined ? {} : { caption: opts.caption }),
    });
    const dir = opts.out ? resolve(cwd, opts.out) : dirname(resolve(cwd, screenshot));
    await mkdir(dir, { recursive: true });
    const file = join(dir, `${basename(screenshot, extname(screenshot))}-${size}.png`);
    await writeFile(file, png);
    console.log(`✔ ${file}`);
  }
}
