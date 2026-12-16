// The app's icons, made from one square picture and the brand colours (docs/adr/0045).
// sharp draws the phone and web icons; Tauri's own `tauri icon` makes the desktop set.
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run as tauri } from "@tauri-apps/cli";
import sharp from "sharp";

/** Where the owner's picture lives: the app's own folder, so template updates leave it alone. */
export const BRAND_DIR = "apps/app/assets/brand";
/** The picture's possible names, most preferred first. */
export const ICON_NAMES = ["icon.svg", "icon.png"] as const;
/** What Expo reads (apps/app/app.config.ts). */
export const APP_IMAGES = "apps/app/assets/images";
/** What the marketing site's plugin shows as its logo and site icon (the theme is app-owned). */
export const SITE_ASSETS = "apps/site/theme/assets";
/** What Tauri reads (apps/desktop/src-tauri/tauri.conf.json). */
export const DESKTOP_ICONS = "apps/desktop/src-tauri/icons";

const SIZE = 1024;
/** Android shows the middle 72 of an adaptive icon's 108 units and trims the rest to a shape. */
const ANDROID_VISIBLE = 72 / 108;

export type IconCheck = { ok: true; format: "png" | "svg" } | { ok: false; error: string };

export interface Brand {
  primary: string;
  background: string;
}

/** Whether a picture will make good icons: a square PNG of 1024 pixels or more, or a square SVG. */
export async function checkIcon(bytes: Uint8Array): Promise<IconCheck> {
  let meta: sharp.Metadata;
  try {
    meta = await sharp(bytes).metadata();
  } catch {
    return { ok: false, error: "That file isn't a picture." };
  }
  const { format, width, height } = meta;
  if (format !== "png" && format !== "svg") {
    return { ok: false, error: `Use a PNG or SVG picture (this one is ${format.toUpperCase()}).` };
  }
  if (width !== height) {
    return {
      ok: false,
      error: `The picture must be square: this one is ${String(width)} × ${String(height)} pixels.`,
    };
  }
  if (format === "png" && width < SIZE) {
    return {
      ok: false,
      error: `The picture must be at least ${String(SIZE)} × ${String(SIZE)} pixels: this one is ${String(width)} × ${String(height)}.`,
    };
  }
  return { ok: true, format };
}

/** The app's own picture, if it has one. */
export async function iconSource(root: string): Promise<string | null> {
  for (const name of ICON_NAMES) {
    const path = join(root, BRAND_DIR, name);
    try {
      await access(path);
      return path;
    } catch {
      // try the next name
    }
  }
  return null;
}

/** The picture at full icon size, see-through parts kept. SVGs are drawn at that size, not scaled. */
async function square(source: string): Promise<Buffer> {
  const bytes = await readFile(source);
  const { format, width } = await sharp(bytes).metadata();
  const density = format === "svg" ? Math.max(72, (72 * SIZE) / width) : undefined;
  return sharp(bytes, density === undefined ? {} : { density })
    .resize(SIZE, SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .png()
    .toBuffer();
}

/**
 * The picture's shape as white on see-through, for Android's themed icons. A picture with
 * see-through parts gives its own outline; an opaque one is read against its corner colour.
 */
async function silhouette(picture: Buffer): Promise<Buffer> {
  const { isOpaque } = await sharp(picture).stats();
  const { data, info } = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
  const out = Buffer.alloc(info.width * info.height * 4, 255);
  const [r0, g0, b0] = [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0];
  for (let i = 0; i < info.width * info.height; i++) {
    const p = i * 4;
    const [r, g, b, a] = [data[p] ?? 0, data[p + 1] ?? 0, data[p + 2] ?? 0, data[p + 3] ?? 0];
    const alpha = isOpaque
      ? Math.min(255, Math.max(0, (Math.hypot(r - r0, g - g0, b - b0) - 24) * 4))
      : a;
    out[p + 3] = alpha;
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
}

/** Shrinks a full-size layer into the part of an Android adaptive icon that always shows. */
function androidLayer(layer: Buffer): Promise<Buffer> {
  const inner = Math.round(SIZE * ANDROID_VISIBLE);
  const edge = Math.floor((SIZE - inner) / 2);
  return sharp(layer)
    .resize(inner, inner)
    .extend({
      top: edge,
      left: edge,
      bottom: SIZE - inner - edge,
      right: SIZE - inner - edge,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
}

/**
 * Makes every icon from the app's picture: the main icon (iPhone and the stores; opaque, the
 * background colour behind see-through parts), Android's adaptive layers and themed icon, the
 * splash picture, the web favicon, the marketing site's logo and home-screen icon, and Tauri's
 * desktop set. Returns the repo paths it wrote.
 */
export async function makeIcons(root: string, brand: Brand): Promise<string[]> {
  const source = await iconSource(root);
  if (!source) {
    throw new Error(`No icon yet: put a square PNG or SVG at ${BRAND_DIR}/icon.png or icon.svg.`);
  }
  const picture = await square(source);
  const files: Record<string, Promise<Buffer>> = {
    "icon.png": sharp(picture).flatten({ background: brand.background }).png().toBuffer(),
    "android-icon-foreground.png": androidLayer(picture),
    "android-icon-background.png": sharp({
      create: { width: SIZE, height: SIZE, channels: 4, background: brand.background },
    })
      .png()
      .toBuffer(),
    "android-icon-monochrome.png": silhouette(picture).then(androidLayer),
    "splash-icon.png": Promise.resolve(picture),
    "favicon.png": sharp(picture).resize(48, 48).png().toBuffer(),
  };
  await mkdir(join(root, APP_IMAGES), { recursive: true });
  const written: string[] = [];
  for (const [name, bytes] of Object.entries(files)) {
    await sharp(await bytes).toFile(join(root, APP_IMAGES, name));
    written.push(`${APP_IMAGES}/${name}`);
  }

  const site: Record<string, Promise<Buffer>> = {
    "icon.png": sharp(picture).resize(512, 512).png().toBuffer(),
    "apple-touch-icon.png": sharp(picture)
      .flatten({ background: brand.background })
      .resize(180, 180)
      .png()
      .toBuffer(),
  };
  await mkdir(join(root, SITE_ASSETS), { recursive: true });
  for (const [name, bytes] of Object.entries(site)) {
    await sharp(await bytes).toFile(join(root, SITE_ASSETS, name));
    written.push(`${SITE_ASSETS}/${name}`);
  }

  // Tauri wants a PNG or SVG it can read; the full-size PNG works for both kinds of picture. It
  // writes into a fresh folder: over its own earlier output on Windows it sometimes can't create
  // its subfolders ("The system cannot find the path specified").
  const fresh = await mkdtemp(join(tmpdir(), "chainsaw-icons-"));
  try {
    await tauri(["icon", join(root, APP_IMAGES, "splash-icon.png"), "--output", fresh], "tauri");
    await cp(fresh, join(root, DESKTOP_ICONS), { recursive: true, force: true });
    for (const name of await readdir(fresh, { recursive: true })) {
      if (/\.(png|ico|icns)$/.test(name)) {
        written.push(`${DESKTOP_ICONS}/${name.replaceAll("\\", "/")}`);
      }
    }
  } finally {
    await rm(fresh, { recursive: true, force: true });
  }
  return written;
}
