#!/usr/bin/env node
import { Command } from "commander";
import { doctor } from "./doctor.ts";
import { platformCheck } from "./platform-check.ts";
import { setup } from "./setup.ts";
import { DAY_CHOICES, searchTerms } from "./search-console/run.ts";
import { keysCheck, keychainTest } from "./keys/cli.ts";
import { provisionCli } from "./provision/cli.ts";
import { frame, icons } from "./look/cli.ts";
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
  .command("search-terms")
  .description(
    "The Google searches that bring people to the marketing site, and what to write about (ADR 0038)",
  )
  .option("--days <days>", "how many days back: 28, 90 or 180", "90")
  .option("--csv <file>", "read a Search Console export (zip or Queries.csv) instead of the API")
  .option("--out <dir>", "write the report under this folder instead of the project")
  .action(async (opts: { days: string; csv?: string; out?: string }) => {
    const days = DAY_CHOICES.find((d) => String(d) === opts.days);
    if (!days) throw new Error(`--days must be one of ${DAY_CHOICES.join(", ")}`);
    await searchTerms({
      root: process.cwd(),
      days,
      ...(opts.csv ? { csv: opts.csv } : {}),
      ...(opts.out ? { outDir: opts.out } : {}),
    });
  });

program
  .command("icons")
  .description(
    "Make every app and desktop icon from apps/app/assets/brand/icon.png (or .svg) and the brand colours (ADR 0045)",
  )
  .action(async () => {
    await icons(process.cwd());
  });

program
  .command("frame")
  .description(
    "Put store screenshots in the newest device frame on the brand colour, at the store's exact size (ADR 0046)",
  )
  .argument("<screenshots...>", "PNG screenshots from the simulator, emulator or browser")
  .requiredOption(
    "--size <size>",
    "app-store-iphone (1320×2868), app-store-ipad (2064×2752), play-phone (1080×1920) or mac-app-store (2880×1800)",
  )
  .option("--device <name>", 'another frame, e.g. "iPhone 17" or "Galaxy S25"')
  .option("--color <color>", "the device's colour, e.g. silver")
  .option("--caption <text>", "a short line above the device")
  .option("--out <dir>", "where to write them (default: next to each screenshot)")
  .action(
    async (
      screenshots: string[],
      opts: { size: string; device?: string; color?: string; caption?: string; out?: string },
    ) => {
      await frame(process.cwd(), screenshots, opts);
    },
  );

const keys = program
  .command("keys")
  .description(
    "The bootstrap keys provisioning runs on, kept in the app's age-encrypted keys file (ADR 0042)",
  );
keys
  .command("check")
  .description(
    "Check every saved key with one read-only call to its service (values never printed)",
  )
  .action(async () => {
    process.exitCode = await keysCheck(process.cwd());
  });
keys
  .command("keychain-test")
  .description("Write, read and delete a throwaway entry in this computer's keychain")
  .action(async () => {
    process.exitCode = await keychainTest();
  });

program
  .command("provision")
  .description(
    "Set up the domain on Cloudflare, the deploy key, firewall, servers and their DNS names (ADR 0047); without --apply, only check",
  )
  .option(
    "--apply",
    "make the changes (stops at each one that costs money or changes something live)",
    false,
  )
  .option("--approve <gate...>", "approve a gate the plan printed (its exact terms)", [])
  .action(async (opts: { apply: boolean; approve: string[] }) => {
    process.exitCode = await provisionCli(process.cwd(), opts);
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
