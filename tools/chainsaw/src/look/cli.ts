// `chainsaw icons`: the Look step's icons, for agents and scripts (docs/adr/0045).
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AppConfig } from "@chainsaw/config";
import { repoRoot } from "../git.ts";
import { makeIcons } from "./icons.ts";

export async function icons(cwd: string): Promise<void> {
  const root = await repoRoot(cwd);
  const { default: config } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as { default: AppConfig };
  const written = await makeIcons(root, config.brand);
  console.log(`✔ Made ${String(written.length)} icons from the app's picture.`);
}
