import { pathToFileURL } from "node:url";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { execa } from "execa";
import type { AppConfig } from "@chainsaw/config";
import { placeholderProblems } from "@chainsaw/config";
import { repoRoot } from "./git.ts";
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
  const terminals = await terminalMultiplexer();
  if (!terminals.found) {
    notes.push(
      `${terminals.program} isn't installed: the Assistant's terminals will stop when it stops (${terminals.install}).`,
    );
  }
  return notes;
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
