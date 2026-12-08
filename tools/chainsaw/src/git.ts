import { rm } from "node:fs/promises";
import { execa } from "execa";
import type { RepoState } from "./preflight.ts";

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execa("git", args, { cwd });
  return stdout.trim();
}

export async function repoRoot(cwd: string): Promise<string> {
  return git(["rev-parse", "--show-toplevel"], cwd);
}

export async function headSha(cwd: string): Promise<string> {
  return git(["rev-parse", "HEAD"], cwd);
}

/** Gathers the facts `preflightProblems` needs. Fetches the upstream first so "pushed" is current. */
export async function readRepoState(cwd: string): Promise<RepoState> {
  const branchName = await git(["rev-parse", "--abbrev-ref", "HEAD"], cwd);
  const branch = branchName === "HEAD" ? null : branchName;

  const porcelain = await git(["status", "--porcelain"], cwd);
  const dirtyFiles = porcelain === "" ? [] : porcelain.split("\n").map((line) => line.slice(3));

  const upstream = await git(
    ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    cwd,
  ).catch(() => null);

  const remote =
    branch === null
      ? null
      : await git(["config", "--get", `branch.${branch}.remote`], cwd).catch(() => null);

  let aheadOfUpstream = 0;
  let behindUpstream = 0;
  if (upstream !== null) {
    await git(["fetch", "--quiet", remote ?? "origin"], cwd);
    const counts = await git(["rev-list", "--left-right", "--count", `HEAD...${upstream}`], cwd);
    const [ahead, behind] = counts.split(/\s+/).map(Number);
    aheadOfUpstream = ahead ?? 0;
    behindUpstream = behind ?? 0;
  }

  return { branch, dirtyFiles, upstream, remote, aheadOfUpstream, behindUpstream };
}

/** The template's branch as last fetched (`upstream/main`), or null when there's no upstream. */
export async function upstreamRef(cwd: string): Promise<string | null> {
  const ref = "refs/remotes/upstream/main";
  return (await git(["rev-parse", "--verify", "-q", ref], cwd).catch(() => "")) ? ref : null;
}

/** Every file in a commit, repo-relative with forward slashes. */
export async function filesAt(cwd: string, ref: string): Promise<Set<string>> {
  return new Set(lines(await git(["ls-tree", "-r", "--name-only", ref], cwd)));
}

/**
 * Files this checkout changed since it last merged `ref`: commits, uncommitted edits and new
 * untracked files. Only this side's changes: what the template changed since doesn't count.
 */
export async function changedSince(cwd: string, ref: string): Promise<string[]> {
  const base = await git(["merge-base", "HEAD", ref], cwd);
  const tracked = lines(await git(["diff", "--name-only", base], cwd));
  const untracked = lines(await git(["ls-files", "--others", "--exclude-standard"], cwd));
  return [...new Set([...tracked, ...untracked])].sort();
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line !== "");
}

export async function addWorktree(cwd: string, path: string, sha: string): Promise<void> {
  await git(["worktree", "add", "--detach", path, sha], cwd);
}

/**
 * Deletes the folder with Node, then has git forget it: `git worktree remove` fails on Windows with
 * "Filename too long" once node_modules goes past 260 characters (unless core.longpaths is set).
 * The retries ride out files a just-stopped process still holds open (EBUSY/EPERM on Windows).
 */
export async function removeWorktree(cwd: string, path: string): Promise<void> {
  await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  await git(["worktree", "prune"], cwd);
}
