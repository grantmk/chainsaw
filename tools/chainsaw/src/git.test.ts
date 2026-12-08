import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addWorktree, removeWorktree } from "./git.ts";

const git = (args: string[], cwd: string) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
  });

describe("worktrees", () => {
  // Regression: on Windows, `git worktree remove` fails with "Filename too long" on paths past 260
  // characters (pnpm's node_modules), leaving the platform check's worktree behind.
  it("removes a worktree whose files go past Windows' 260-character path limit", async () => {
    const repo = mkdtempSync(join(tmpdir(), "chainsaw-git-"));
    git(["init", "-q"], repo);
    writeFileSync(join(repo, "a.txt"), "a");
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "a"], repo);
    const sha = git(["rev-parse", "HEAD"], repo).trim();

    const worktree = `${repo}-wt`;
    await addWorktree(repo, worktree, sha);
    let deep = worktree;
    while (deep.length < 300) deep = join(deep, "node_modules_deep_folder");
    mkdirSync(deep, { recursive: true });
    writeFileSync(join(deep, "file.txt"), "x");

    await removeWorktree(repo, worktree);

    expect(existsSync(worktree)).toBe(false);
    expect(git(["worktree", "list", "--porcelain"], repo)).not.toContain("-wt");
  }, 30_000);
});
