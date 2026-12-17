// `chainsaw provision` (docs/adr/0047): the plan, or with --apply the changes, stopping at each
// gate until it's approved with --approve. Never prints a key.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AppConfig } from "@chainsaw/config/app";
import { createKeys } from "../keys/service.ts";
import { defaultStore } from "../keys/store.ts";
import { provision, type PlanState } from "./index.ts";

const MARKS: Record<PlanState, string> = {
  done: "✓",
  todo: "·",
  approval: "?",
  waiting: "…",
  blocked: " ",
  failed: "✖",
};

export async function provisionCli(
  root: string,
  opts: { apply: boolean; approve: string[] },
): Promise<number> {
  const { default: config } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as {
    default: AppConfig;
  };
  const keys = createKeys({ root, store: await defaultStore() });
  const result = await provision(keys, config, {
    apply: opts.apply,
    approved: opts.approve,
    onProgress: (text) => {
      console.log(`  ${text}`);
    },
  });
  console.log("");
  for (const entry of result.plan) {
    console.log(`${MARKS[entry.state]} ${entry.title}: ${entry.detail}`);
    if (entry.gate)
      console.log(`    ${entry.gate.ask}\n    approve with: --approve "${entry.gate.id}"`);
  }
  const left = result.plan.filter((e) => e.state !== "done").length;
  console.log(left ? `\n${String(left)} step(s) not done yet.` : "\nEverything is set up.");
  return left ? 1 : 0;
}
