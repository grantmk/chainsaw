// The Look step's server side (docs/adr/0045): the brand colours in chainsaw.config.ts and the one
// picture every icon is made from. Each change makes the icons again, so the previews are the real
// files the app and desktop builds use.
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  APP_IMAGES,
  BRAND_DIR,
  checkIcon,
  ICON_NAMES,
  iconSource,
  makeIcons,
} from "@chainsaw/cli/look";
import type { LookActionResponse, LookStatus, SaveColours } from "../shared/api.ts";
import { readConfig, saveBrand } from "./config-file.ts";

export async function lookReasons(root: string): Promise<string[]> {
  return (await iconSource(root))
    ? []
    : ["Add your app's icon: a square picture every icon is made from."];
}

export class LookStep {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  async status(): Promise<LookStatus> {
    const config = await readConfig(this.root);
    if (!config.ok) throw new Error(config.error);
    let iconVersion: string | null = null;
    if (await iconSource(this.root)) {
      try {
        iconVersion = String((await stat(join(this.root, APP_IMAGES, "icon.png"))).mtimeMs);
      } catch {
        iconVersion = null;
      }
    }
    return { brand: config.config.brand, iconVersion };
  }

  /** Saves the picture in place of any earlier one, then makes the icons from it. */
  async saveIcon(bytes: Uint8Array): Promise<LookActionResponse> {
    const check = await checkIcon(bytes);
    if (!check.ok) return check;
    const dir = join(this.root, BRAND_DIR);
    await mkdir(dir, { recursive: true });
    for (const name of ICON_NAMES) await rm(join(dir, name), { force: true });
    await writeFile(join(dir, `icon.${check.format}`), bytes);
    return this.make();
  }

  /** Saves the colours; the icons are made again, since the background shows behind them. */
  async saveColours(brand: SaveColours): Promise<LookActionResponse> {
    const saved = await saveBrand(this.root, brand);
    if (!saved.ok) return { ok: false, error: saved.error };
    if (!(await iconSource(this.root))) return { ok: true, look: await this.status() };
    return this.make();
  }

  private async make(): Promise<LookActionResponse> {
    const { brand } = await this.status();
    await makeIcons(this.root, brand);
    return { ok: true, look: await this.status() };
  }
}
