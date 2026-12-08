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
