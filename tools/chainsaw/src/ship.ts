import { pathToFileURL } from "node:url";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { addWorktree, headSha, readRepoState, removeWorktree, repoRoot } from "./git.ts";
import type { AppConfig } from "@chainsaw/config";
import { placeholderProblems } from "@chainsaw/config";
import { preflightProblems } from "./preflight.ts";

export interface ShipOptions {
  branch: string;
  keepWorktree: boolean;
  /** Only for developing the chainsaw template itself, which ships with example values. */
  allowPlaceholderConfig: boolean;
}

/**
 * Phase 1 of `chainsaw ship` (docs/ENVIRONMENTS.md): verify the commit is clean and pushed, then run
 * every check from a clean worktree of exactly that commit. Later phases add building every artifact
 * once and uploading the candidate to the release controller.
 */
export async function ship(cwd: string, options: ShipOptions): Promise<void> {
  const root = await repoRoot(cwd);

  step("Preflight");
  const problems = preflightProblems(await readRepoState(root), { branch: options.branch });
  if (!options.allowPlaceholderConfig) {
    const { default: appConfig } = (await import(
      pathToFileURL(join(root, "chainsaw.config.ts")).href
    )) as {
      default: AppConfig;
    };
    problems.push(...placeholderProblems(appConfig));
  }
  if (problems.length > 0) {
    throw new Error(`Can't ship:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  const sha = await headSha(root);
  console.log(`  shipping ${sha}`);

  const worktree = await mkdtemp(join(tmpdir(), `chainsaw-ship-${sha.slice(0, 8)}-`));
  step(`Clean worktree at ${worktree}`);
  await addWorktree(root, worktree, sha);

  try {
    step("Install (frozen lockfile)");
    await run("pnpm", ["install", "--frozen-lockfile"], worktree);

    step("Formatting");
    await run("pnpm", ["exec", "prettier", "--check", "."], worktree);

    step("Lint, typecheck, test");
    // Share the Turborepo cache with the main checkout so unchanged packages are skipped.
    await run(
      "pnpm",
      [
        "exec",
        "turbo",
        "run",
        "lint",
        "typecheck",
        "test",
        `--cache-dir=${join(root, ".turbo", "cache")}`,
      ],
      worktree,
    );
  } finally {
    if (options.keepWorktree) {
      console.log(`  kept worktree at ${worktree}`);
    } else {
      await removeWorktree(root, worktree);
    }
  }

  step(`Shipped ${sha.slice(0, 8)}: all checks passed`);
  console.log(
    "  (building and uploading the candidate arrives in later phases; see docs/ROADMAP.md)",
  );
}

function step(title: string): void {
  console.log(`\n▶ ${title}`);
}

async function run(command: string, args: string[], cwd: string): Promise<void> {
  await execa(command, args, { cwd, stdio: "inherit", env: { CI: "1" } });
}
