import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  APP_IMAGES,
  BRAND_DIR,
  checkIcon,
  DESKTOP_ICONS,
  iconSource,
  makeIcons,
  SITE_ASSETS,
} from "./icons.ts";

const brand = { primary: "#4F46E5", background: "#FFEECC" };

/** A red disc on a transparent square: corners see-through, middle solid. */
function disc(size = 1024): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}"><circle cx="${String(size / 2)}" cy="${String(size / 2)}" r="${String(size / 4)}" fill="#ff0000"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** A red disc on an opaque blue square: no transparency at all. */
function opaque(size = 1024): Promise<Buffer> {
  return sharp({ create: { width: size, height: size, channels: 3, background: "#0000ff" } })
    .composite([
      {
        input: Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${String(size)}" height="${String(size)}"><circle cx="${String(size / 2)}" cy="${String(size / 2)}" r="${String(size / 4)}" fill="#ff0000"/></svg>`,
        ),
      },
    ])
    .png()
    .toBuffer();
}

async function pixel(file: string, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * 4;
  return [...data.subarray(at, at + 4)];
}

async function appWithIcon(bytes: Buffer, name = "icon.png"): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "look-"));
  await mkdir(join(root, BRAND_DIR), { recursive: true });
  await writeFile(join(root, BRAND_DIR, name), bytes);
  return root;
}

describe("checkIcon", () => {
  it("takes a square PNG of at least 1024 pixels", async () => {
    expect(await checkIcon(await disc())).toEqual({ ok: true, format: "png" });
  });

  it("takes a square SVG at any size", async () => {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>`,
    );
    expect(await checkIcon(svg)).toEqual({ ok: true, format: "svg" });
  });

  it("says why a picture won't do", async () => {
    const wide = await sharp({
      create: { width: 1200, height: 1024, channels: 4, background: "#000" },
    })
      .png()
      .toBuffer();
    expect(await checkIcon(wide)).toEqual({
      ok: false,
      error: "The picture must be square: this one is 1200 × 1024 pixels.",
    });
    expect(await checkIcon(await disc(512))).toEqual({
      ok: false,
      error: "The picture must be at least 1024 × 1024 pixels: this one is 512 × 512.",
    });
    const jpeg = await sharp(await disc())
      .jpeg()
      .toBuffer();
    expect(await checkIcon(jpeg)).toEqual({
      ok: false,
      error: "Use a PNG or SVG picture (this one is JPEG).",
    });
    expect(await checkIcon(Buffer.from("not a picture"))).toEqual({
      ok: false,
      error: "That file isn't a picture.",
    });
  });
});

describe("iconSource", () => {
  it("finds the app's own icon, or none", async () => {
    const root = await appWithIcon(await disc());
    expect(await iconSource(root)).toBe(join(root, BRAND_DIR, "icon.png"));
    expect(await iconSource(await mkdtemp(join(tmpdir(), "look-")))).toBeNull();
  });
});

describe("makeIcons", () => {
  it("makes every app and desktop icon from the one picture and the brand colours", async () => {
    const root = await appWithIcon(await disc());
    const written = await makeIcons(root, brand);
    const images = join(root, APP_IMAGES);
    for (const name of [
      "icon.png",
      "android-icon-foreground.png",
      "android-icon-background.png",
      "android-icon-monochrome.png",
      "splash-icon.png",
      "favicon.png",
    ]) {
      expect(written).toContain(`${APP_IMAGES}/${name}`);
    }

    // The main icon (iPhone, stores) has no see-through parts: the background colour shows instead.
    expect((await sharp(join(images, "icon.png")).metadata()).width).toBe(1024);
    expect(await pixel(join(images, "icon.png"), 0, 0)).toEqual([0xff, 0xee, 0xcc, 255]);
    expect(await pixel(join(images, "icon.png"), 512, 512)).toEqual([255, 0, 0, 255]);

    // Android draws the foreground over the background colour and trims the edges to a shape.
    expect(await pixel(join(images, "android-icon-background.png"), 5, 5)).toEqual([
      0xff, 0xee, 0xcc, 255,
    ]);
    expect((await pixel(join(images, "android-icon-foreground.png"), 0, 0))[3]).toBe(0);
    expect(await pixel(join(images, "android-icon-foreground.png"), 512, 512)).toEqual([
      255, 0, 0, 255,
    ]);
    // Themed icons: white where the picture is, see-through elsewhere.
    expect(await pixel(join(images, "android-icon-monochrome.png"), 512, 512)).toEqual([
      255, 255, 255, 255,
    ]);
    expect((await pixel(join(images, "android-icon-monochrome.png"), 0, 0))[3]).toBe(0);

    expect((await sharp(join(images, "favicon.png")).metadata()).width).toBe(48);

    // The marketing site: the logo keeps its see-through parts; the home-screen icon doesn't.
    const site = join(root, SITE_ASSETS);
    expect((await sharp(join(site, "icon.png")).metadata()).width).toBe(512);
    expect((await pixel(join(site, "icon.png"), 0, 0))[3]).toBe(0);
    expect((await sharp(join(site, "apple-touch-icon.png")).metadata()).width).toBe(180);
    expect(await pixel(join(site, "apple-touch-icon.png"), 0, 0)).toEqual([0xff, 0xee, 0xcc, 255]);
    expect(written).toEqual(
      expect.arrayContaining([`${SITE_ASSETS}/icon.png`, `${SITE_ASSETS}/apple-touch-icon.png`]),
    );

    const desktop = await readdir(join(root, DESKTOP_ICONS));
    expect(desktop).toEqual(expect.arrayContaining(["icon.ico", "icon.icns", "32x32.png"]));
    expect(written).toContain(`${DESKTOP_ICONS}/icon.ico`);
  }, 60_000);

  it("finds the shape in a picture with no see-through parts, for Android's themed icon", async () => {
    const root = await appWithIcon(await opaque());
    await makeIcons(root, brand);
    const mono = join(root, APP_IMAGES, "android-icon-monochrome.png");
    expect(await pixel(mono, 512, 512)).toEqual([255, 255, 255, 255]);
    expect((await pixel(mono, 0, 0))[3]).toBe(0);
  }, 60_000);

  it("makes them again over the last ones, as each change of colour or picture does", async () => {
    const root = await appWithIcon(await disc());
    await makeIcons(root, brand);
    await makeIcons(root, { ...brand, background: "#000000" });
    expect(await pixel(join(root, APP_IMAGES, "icon.png"), 0, 0)).toEqual([0, 0, 0, 255]);
    expect(await readdir(join(root, DESKTOP_ICONS))).toContain("icon.ico");
  }, 60_000);

  it("makes them from an SVG too", async () => {
    const svg = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="16" fill="#ff0000"/></svg>`,
    );
    const root = await appWithIcon(svg, "icon.svg");
    await makeIcons(root, brand);
    expect((await sharp(join(root, APP_IMAGES, "icon.png")).metadata()).width).toBe(1024);
    expect(await readFile(join(root, DESKTOP_ICONS, "icon.ico"))).not.toHaveLength(0);
  }, 60_000);

  it("says so when there's no picture yet", async () => {
    await expect(makeIcons(await mkdtemp(join(tmpdir(), "look-")), brand)).rejects.toThrow(
      `No icon yet: put a square PNG or SVG at ${BRAND_DIR}/icon.png or icon.svg.`,
    );
  });
});
