// The GitHub step (docs/adr/0030): gives this folder its own GitHub repository with the GitHub CLI
// and the person's own `gh` login. A copy of the template keeps the template as `upstream`.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import which from "which";
import { gitHubRepoOf } from "@chainsaw/config/app";
import type { CreateRepo, GitHubResponse } from "../shared/api.ts";

export { gitHubRepoOf };

const run = promisify(execFile);

/** What the Assistant needs from `gh`; tests pass a fake. */
export interface GitHubCli {
  /** null: `gh` isn't installed. login null: installed but signed out. */
  account(): Promise<{ login: string | null; orgs: string[] } | null>;
  /** `gh repo create … --source <root> --remote origin [--push]`. */
  create(root: string, repo: CreateRepo, push: boolean): Promise<void>;
  /** The clone URL for an existing repo the person can see, or null. */
  cloneUrl(repo: string): Promise<string | null>;
}

export function ghInstallHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return "winget install GitHub.cli";
  if (platform === "darwin") return "brew install gh";
  return "sudo apt install gh  (or see cli.github.com for your distribution)";
}

/** The real `gh`, resolved to a full path (PATHEXT on Windows). */
export function ghCli(): GitHubCli {
  const env = { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" };
  const gh = async (args: string[], cwd?: string): Promise<string> => {
    const path = await which("gh");
    const { stdout } = await run(path, args, { env, ...(cwd ? { cwd } : {}) });
    return stdout.trim();
  };
  return {
    account: async () => {
      if (!(await which("gh", { nothrow: true }))) return null;
      const login = await gh(["api", "user", "--jq", ".login"]).catch(() => null);
      if (!login) return { login: null, orgs: [] };
      const orgs = await gh(["api", "user/orgs", "--jq", ".[].login"]).catch(() => "");
      return { login, orgs: orgs.split(/\r?\n/).filter(Boolean) };
    },
    create: async (root, repo, push) => {
      await gh(
        [
          "repo",
          "create",
          `${repo.owner}/${repo.name}`,
          `--${repo.visibility}`,
          "--source",
          root,
          "--remote",
          "origin",
          ...(push ? ["--push"] : []),
        ],
        root,
      );
    },
    cloneUrl: async (repo) => {
      const protocol = await gh(["config", "get", "git_protocol"]).catch(() => "https");
      const field = protocol === "ssh" ? ".sshUrl" : '.url + ".git"';
      return gh(["repo", "view", repo, "--json", "url,sshUrl", "--jq", field]).catch(() => null);
    },
  };
}

async function git(root: string, args: string[]): Promise<string> {
  const { stdout } = await run(await which("git"), args, { cwd: root });
  return stdout.trim();
}

function sameRepo(a: string | null, b: string): boolean {
  return a !== null && a.toLowerCase() === b.toLowerCase();
}

export async function remotes(root: string): Promise<Map<string, string>> {
  const out = await git(root, ["remote", "-v"]).catch(() => "");
  const map = new Map<string, string>();
  for (const line of out.split(/\r?\n/)) {
    const [name, url, kind] = line.split(/\s+/);
    if (name && url && kind === "(fetch)") map.set(name, url);
  }
  return map;
}

async function hasCommits(root: string): Promise<boolean> {
  return git(root, ["rev-parse", "--verify", "HEAD"]).then(
    () => true,
    () => false,
  );
}

/** The local half of the step: what `origin` and `upstream` point at. No network. */
export async function repoState(
  root: string,
  templateRepo: string,
): Promise<Pick<GitHubResponse, "repo" | "originIsTemplate" | "otherOrigin" | "upstream">> {
  const all = await remotes(root);
  const origin = all.get("origin") ?? null;
  const originRepo = origin ? gitHubRepoOf(origin) : null;
  const originIsTemplate = sameRepo(originRepo, templateRepo);
  return {
    repo:
      originRepo && !originIsTemplate
        ? { name: originRepo, url: `https://github.com/${originRepo}` }
        : null,
    originIsTemplate,
    otherOrigin: origin && !originRepo ? origin : null,
    upstream: all.get("upstream") ?? null,
  };
}

/** Why the GitHub step isn't done, for the step list. */
export async function githubReasons(root: string, templateRepo: string): Promise<string[]> {
  const state = await repoState(root, templateRepo);
  if (state.repo) return [];
  if (state.originIsTemplate) {
    return ["origin is still the chainsaw template: create this app's own repository."];
  }
  return ["No GitHub repository is attached to this folder yet."];
}

export async function githubStatus(
  root: string,
  options: { cli: GitHubCli; templateRepo: string; suggestedName: string },
): Promise<GitHubResponse> {
  const account = await options.cli.account();
  return {
    cli: account === null ? "missing" : account.login === null ? "signed-out" : "ready",
    installHint: ghInstallHint(),
    login: account?.login ?? null,
    owners: account?.login ? [account.login, ...account.orgs] : [],
    ...(await repoState(root, options.templateRepo)),
    hasCommits: await hasCommits(root),
    suggestedName: options.suggestedName,
  };
}

/** Frees `origin` for the app's own repo: the template's origin becomes `upstream`. */
async function moveTemplateOrigin(root: string, templateRepo: string): Promise<void> {
  const state = await repoState(root, templateRepo);
  if (state.repo)
    throw new RepoError(`This folder already has its repository: ${state.repo.name}.`);
  if (state.otherOrigin) {
    throw new RepoError(
      `origin already points at ${state.otherOrigin}. Remove or rename it first (git remote rename origin old-origin).`,
    );
  }
  if (!state.originIsTemplate) return;
  // Keep the template for pulling updates; one upstream is enough.
  await git(
    root,
    state.upstream ? ["remote", "remove", "origin"] : ["remote", "rename", "origin", "upstream"],
  );
}

export class RepoError extends Error {}

export async function createRepo(
  root: string,
  repo: CreateRepo,
  options: { cli: GitHubCli; templateRepo: string },
): Promise<void> {
  await moveTemplateOrigin(root, options.templateRepo);
  try {
    await options.cli.create(root, repo, await hasCommits(root));
  } catch (error) {
    throw new RepoError(ghMessage(error));
  }
}

export async function linkRepo(
  root: string,
  repo: string,
  options: { cli: GitHubCli; templateRepo: string },
): Promise<void> {
  if (sameRepo(repo, options.templateRepo)) {
    throw new RepoError("That's the chainsaw template, not this app's repository.");
  }
  const url = await options.cli.cloneUrl(repo);
  if (!url) throw new RepoError(`Couldn't find ${repo} with your GitHub login.`);
  await moveTemplateOrigin(root, options.templateRepo);
  await git(root, ["remote", "add", "origin", url]);
}

/** gh's own explanation (e.g. "Name already exists on this account"), without the noise. */
function ghMessage(error: unknown): string {
  const stderr =
    typeof error === "object" && error !== null && "stderr" in error ? String(error.stderr) : "";
  const line = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  return line ?? (error instanceof Error ? error.message : "gh repo create failed.");
}
