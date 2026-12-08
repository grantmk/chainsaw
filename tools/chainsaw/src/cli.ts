#!/usr/bin/env node
import { Command } from "commander";
import { doctor } from "./doctor.ts";
import { platformCheck } from "./platform-check.ts";
import { setup } from "./setup.ts";
import { ship } from "./ship.ts";
import { describeUpdate, update } from "./update.ts";

const program = new Command()
  .name("chainsaw")
  .description("Ship, provision and release apps built from chainsaw (see docs/).");

program
  .command("ship")
  .description("Check and build a clean, pushed commit, then hand it to the release pipeline")
  .option("--branch <name>", "branch allowed to ship", "main")
  .option("--keep-worktree", "keep the temporary worktree for debugging", false)
  .option(
    "--allow-placeholder-config",
    "allow template example values (chainsaw template development only)",
    false,
  )
  .action(
    async (opts: { branch: string; keepWorktree: boolean; allowPlaceholderConfig: boolean }) => {
      await ship(process.cwd(), opts);
    },
  );

program
  .command("doctor")
  .description("Check what still needs doing before this app can ship (e.g. template placeholders)")
  .action(async () => {
    process.exitCode = await doctor(process.cwd());
  });

program
  .command("update")
  .description(
    "Merge the chainsaw template's latest main into this app, then install and check (ADR 0031)",
  )
  .action(async () => {
    const { text, ok } = describeUpdate(await update(process.cwd()));
    console.log(text);
    process.exitCode = ok ? 0 : 1;
  });

program
  .command("setup")
  .description("Get a fresh clone running locally: .env, Docker services, migrations, seed data")
  .action(async () => {
    await setup(process.cwd());
  });

program
  .command("platform-check")
  .description("Run everything the template sets up, in order, on this machine (docs/PLATFORMS.md)")
  .option("--keep", "keep the temporary worktree (Docker volumes are still removed)", false)
  .option("--no-record", "don't write this machine's result into docs/PLATFORMS.md")
  .action(async (opts: { keep: boolean; record: boolean }) => {
    process.exitCode = (await platformCheck(process.cwd(), opts)) ? 0 : 1;
  });

program.parseAsync().catch((error: unknown) => {
  console.error(`\n✖ ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
