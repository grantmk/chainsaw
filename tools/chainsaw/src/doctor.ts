import { pathToFileURL } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execa } from "execa";
import type { AppConfig } from "@chainsaw/config";
import { gitHubRepoOf, localPatches, placeholderProblems, TEMPLATE_REPO } from "@chainsaw/config";
import { changedSince, filesAt, repoRoot, upstreamRef } from "./git.ts";
import { overlaps, portsOf, readRegistry, registerExisting } from "./ports.ts";

/** Optional tools: missing ones are reported, not fatal. */
async function toolNotes(root: string): Promise<string[]> {
  const notes: string[] = [];
  const envPath = join(root, ".env");
  if (existsSync(envPath)) {
    const clashes = overlaps(await readRegistry(), root, portsOf(readFileSync(envPath, "utf8")));
    for (const clash of clashes) {
      notes.push(
        `Local ports clash with another project (${clash}): both can't run at once. Delete .env and run pnpm bootstrap to pick free ones.`,
      );
    }
    await registerExisting(root);
  }
  const repo = await appRepoNote(root);
  if (repo) notes.push(repo);
  const patches = await localPatchNote(root);
  if (patches) notes.push(patches);
  const terminals = await terminalMultiplexer();
  if (!terminals.found) {
    notes.push(
      `${terminals.program} isn't installed: the Assistant's terminals will stop when it stops (${terminals.install}).`,
    );
  }
  return notes;
}

/** Why this folder has no GitHub repository of its own yet (ADR 0030), or null when it has one. */
export async function appRepoNote(root: string): Promise<string | null> {
  const origin = await execa("git", ["remote", "get-url", "origin"], { cwd: root, reject: false });
  const url = origin.exitCode === 0 ? origin.stdout.trim() : null;
  const repo = url ? gitHubRepoOf(url) : null;
  if (repo && repo.toLowerCase() !== TEMPLATE_REPO.toLowerCase()) return null;
  const why = !url
    ? "there's no origin remote"
    : repo
      ? "origin is still the chainsaw template"
      : `origin (${url}) isn't on GitHub`;
  return `This app has no GitHub repository of its own yet (${why}): use the Assistant's GitHub step, or step 0 of /chainsaw-kickoff.`;
}

/**
 * The app's edits to template-owned files since it last merged the template (ADR 0031), or null
 * when there are none or there's no `upstream` (the template itself).
 */
export async function localPatchNote(root: string): Promise<string | null> {
  const upstream = await upstreamRef(root);
  if (!upstream) return null;
  const patches = localPatches(await changedSince(root, upstream), await filesAt(root, upstream));
  if (patches.length === 0) return null;
  const shown = patches.slice(0, 10).map((path) => `\n    ${path}`);
  const more = patches.length > 10 ? `\n    … and ${String(patches.length - 10)} more` : "";
  return `${String(patches.length)} change(s) to files the chainsaw template owns:${shown.join("")}${more}\n  Make framework fixes in chainsaw and pull them in with \`chainsaw update\`; a change kept here can conflict on every update (docs/adr/0031). App decisions go in docs/app/adr/.`;
}

/** The Assistant's terminals: tmux on macOS/Linux, psmux in PowerShell on Windows (ADR 0029). */
export async function terminalMultiplexer(platform: NodeJS.Platform = process.platform): Promise<{
  program: "tmux" | "psmux";
  found: boolean;
  install: string;
}> {
  const program = platform === "win32" ? "psmux" : "tmux";
  const install =
    platform === "win32"
      ? "winget install psmux"
      : platform === "darwin"
        ? "brew install tmux"
        : "sudo apt install tmux";
  const result = await execa(program, ["-V"], { reject: false });
  return { program, found: result.exitCode === 0, install };
}

/** Reports what still needs doing before an app built from chainsaw can ship. */
export async function doctor(cwd: string): Promise<number> {
  const root = await repoRoot(cwd);
  const { default: appConfig } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as {
    default: AppConfig;
  };
  const problems = placeholderProblems(appConfig);
  for (const note of await toolNotes(root)) console.log(`• ${note}`);
  if (problems.length === 0) {
    console.log("✔ chainsaw.config.ts has no template placeholders left.");
    return 0;
  }
  console.log(
    `✖ ${problems.length} thing(s) to fix:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
  );
  return 1;
}
