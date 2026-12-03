import { join } from "node:path";
import type { AppConfig } from "@chainsaw/config";
import { repoRoot } from "./git.ts";
import { placeholderProblems } from "./placeholders.ts";

/** Reports what still needs doing before an app built from chainsaw can ship. */
export async function doctor(cwd: string): Promise<number> {
  const root = await repoRoot(cwd);
  const { default: appConfig } = (await import(join(root, "chainsaw.config.ts"))) as {
    default: AppConfig;
  };
  const problems = placeholderProblems(appConfig);
  if (problems.length === 0) {
    console.log("✔ chainsaw.config.ts has no template placeholders left.");
    return 0;
  }
  console.log(
    `✖ ${problems.length} thing(s) to fix:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
  );
  return 1;
}
