import { join } from "node:path";
import { execa } from "execa";
import type { AppConfig } from "@chainsaw/config";
import { placeholderProblems } from "@chainsaw/config";
import { repoRoot } from "./git.ts";

/** Optional tools: missing ones are reported, not fatal. */
async function toolNotes(): Promise<string[]> {
  const notes: string[] = [];
  const tmux = await execa("tmux", ["-V"], { reject: false });
  if (tmux.exitCode !== 0) {
    const install = process.platform === "darwin" ? "brew install tmux" : "sudo apt install tmux";
    notes.push(
      `tmux isn't installed: the Assistant's terminals will stop when it stops (${install}).`,
    );
  }
  return notes;
}

/** Reports what still needs doing before an app built from chainsaw can ship. */
export async function doctor(cwd: string): Promise<number> {
  const root = await repoRoot(cwd);
  const { default: appConfig } = (await import(join(root, "chainsaw.config.ts"))) as {
    default: AppConfig;
  };
  const problems = placeholderProblems(appConfig);
  for (const note of await toolNotes()) console.log(`• ${note}`);
  if (problems.length === 0) {
    console.log("✔ chainsaw.config.ts has no template placeholders left.");
    return 0;
  }
  console.log(
    `✖ ${problems.length} thing(s) to fix:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
  );
  return 1;
}
