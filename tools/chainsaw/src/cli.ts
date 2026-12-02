#!/usr/bin/env node
import { Command } from "commander";
import { ship } from "./ship.ts";

const program = new Command()
  .name("chainsaw")
  .description("Ship, provision and release apps built from chainsaw (see docs/).");

program
  .command("ship")
  .description("Check and build a clean, pushed commit, then hand it to the release pipeline")
  .option("--branch <name>", "branch allowed to ship", "main")
  .option("--keep-worktree", "keep the temporary worktree for debugging", false)
  .action(async (opts: { branch: string; keepWorktree: boolean }) => {
    await ship(process.cwd(), opts);
  });

program.parseAsync().catch((error: unknown) => {
  console.error(`\n✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
