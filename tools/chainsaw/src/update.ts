// `chainsaw update`: merge the chainsaw template's latest main into an app (ADR 0031). A thin
// wrapper around git: the ownership split keeps plain merges clean, pnpm install resolves the
// lock file, and anything else is left to the person or agent like any other merge conflict.
import { ownerOf } from "@chainsaw/config";
import { execa } from "execa";
import { filesAt, repoRoot, upstreamRef } from "./git.ts";
import { localPatchNote } from "./doctor.ts";

export interface UpdateSteps {
  install(root: string): Promise<void>;
  /** True when lint, typecheck and tests pass. */
  check(root: string): Promise<boolean>;
}

export type UpdateResult =
  | { status: "up-to-date" }
  | { status: "updated"; localPatches: string | null }
  | { status: "conflicts"; conflicts: { path: string; owner: "template" | "app" | "shared" }[] }
  | { status: "check-failed" };

const LOCK_FILE = "pnpm-lock.yaml";

const pnpmSteps: UpdateSteps = {
  install: async (root) => {
    // Not --frozen-lockfile: a conflicted lock file is rewritten from both sides' manifests.
    await execa("pnpm", ["install"], { cwd: root, stdio: "inherit" });
  },
  check: async (root) =>
    (await execa("pnpm", ["check"], { cwd: root, stdio: "inherit", reject: false })).exitCode === 0,
};

async function git(args: string[], cwd: string): Promise<string> {
  return (await execa("git", args, { cwd })).stdout.trim();
}

export async function update(cwd: string, steps: UpdateSteps = pnpmSteps): Promise<UpdateResult> {
  const root = await repoRoot(cwd);
  const remote = await execa("git", ["remote", "get-url", "upstream"], {
    cwd: root,
    reject: false,
  });
  if (remote.exitCode !== 0) {
    throw new Error(
      "There's no upstream remote: this folder isn't an app made from chainsaw (or is chainsaw itself). Add it with `git remote add upstream <chainsaw repo URL>`.",
    );
  }
  if ((await git(["status", "--porcelain"], root)) !== "") {
    throw new Error("There are uncommitted changes: commit or stash them first.");
  }

  await git(["fetch", "--quiet", "upstream"], root);
  const upstream = await upstreamRef(root);
  if (!upstream) throw new Error("upstream has no main branch.");
  const merged = await execa("git", ["merge-base", "--is-ancestor", upstream, "HEAD"], {
    cwd: root,
    reject: false,
  });
  if (merged.exitCode === 0) return { status: "up-to-date" };

  await execa(
    "git",
    [
      "merge",
      "--no-commit",
      "--no-ff",
      "-m",
      "Merge chainsaw template updates from upstream",
      upstream,
    ],
    { cwd: root, reject: false },
  );
  const conflicted = (await git(["diff", "--name-only", "--diff-filter=U"], root))
    .split("\n")
    .filter((path) => path !== "");
  const others = conflicted.filter((path) => path !== LOCK_FILE);
  if (others.length > 0) {
    const template = await filesAt(root, upstream);
    return {
      status: "conflicts",
      conflicts: others.map((path) => ({ path, owner: ownerOf(path, template) })),
    };
  }

  await steps.install(root);
  await git(["add", LOCK_FILE], root);
  if (!(await steps.check(root))) return { status: "check-failed" };
  await git(["commit", "--no-edit", "--quiet"], root);
  return { status: "updated", localPatches: await localPatchNote(root) };
}

/** What the person or agent does next, for the CLI. */
export function describeUpdate(result: UpdateResult): { text: string; ok: boolean } {
  switch (result.status) {
    case "up-to-date":
      return { text: "✔ Already up to date with the chainsaw template.", ok: true };
    case "updated":
      return {
        text: `✔ Merged the chainsaw template's updates; pnpm check passes.${result.localPatches ? `\n• ${result.localPatches}` : ""}\n  Push when ready.`,
        ok: true,
      };
    case "check-failed":
      return {
        text: "✖ The merge is in place but pnpm check fails, so it isn't committed. Fix what broke, then `git commit --no-edit`; or `git merge --abort` to undo.",
        ok: false,
      };
    case "conflicts": {
      const advice = {
        template:
          "chainsaw's file, which the app also changed: usually take chainsaw's version (`git checkout --theirs -- <file>`) and reapply the app's change only if it's still needed",
        shared: "both sides add entries here: keep both",
        app: "the app's file: keep the app's version (`git checkout --ours -- <file>`)",
      } as const;
      const lines = result.conflicts.map((c) => `  - ${c.path} (${c.owner}): ${advice[c.owner]}`);
      return {
        text: `✖ The merge stopped on ${String(result.conflicts.length)} conflict(s):\n${lines.join("\n")}\n  Resolve them, \`git add\` each, then run \`pnpm install\`, \`pnpm check\` and \`git commit --no-edit\`; or \`git merge --abort\` to undo.`,
        ok: false,
      };
    }
  }
}
