// The GitHub step against real git in a temp folder, with a fake `gh` (nothing reaches GitHub).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { GitHubResponse, RepoActionResponse, StepStatus } from "../shared/api.ts";
import { gitHubRepoOf, remotes } from "./github.ts";
import { FakeGitHub, startHarness, type Harness } from "./test-helpers.ts";

const run = promisify(execFile);
const TEMPLATE = "chainsaw-test/template";

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

async function git(root: string, ...args: string[]) {
  await run("git", args, { cwd: root });
}

/** A copy of the template: a git repo with one commit whose origin is the template. */
async function templateCopy(gh: FakeGitHub, origin = `https://github.com/${TEMPLATE}.git`) {
  h = await startHarness({ github: gh, templateRepo: TEMPLATE });
  await git(h.root, "init", "-q", "-b", "main");
  await git(
    h.root,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "init",
  );
  if (origin) await git(h.root, "remote", "add", "origin", origin);
  return h;
}

async function githubStep(harness: Harness): Promise<StepStatus | undefined> {
  const steps = (await harness.api("GET", "/api/steps")).json as StepStatus[];
  return steps.find((s) => s.id === "github");
}

describe("GitHub remote URLs", () => {
  it("reads owner/name from https, ssh and scp-style URLs", () => {
    expect(gitHubRepoOf("https://github.com/acme/notes.git")).toBe("acme/notes");
    expect(gitHubRepoOf("https://github.com/acme/notes")).toBe("acme/notes");
    expect(gitHubRepoOf("git@github.com:acme/notes.git")).toBe("acme/notes");
    expect(gitHubRepoOf("ssh://git@github.com/acme/notes.git")).toBe("acme/notes");
    expect(gitHubRepoOf("https://gitlab.com/acme/notes.git")).toBeNull();
  });
});

describe("the GitHub step", () => {
  it("comes right after Details and isn't done while origin is the template", async () => {
    const harness = await templateCopy(new FakeGitHub());
    const steps = (await harness.api("GET", "/api/steps")).json as StepStatus[];
    expect(steps.map((s) => s.id).slice(0, 3)).toEqual(["details", "github", "idea"]);
    expect(await githubStep(harness)).toMatchObject({
      status: "todo",
      reasons: [expect.stringContaining("still the chainsaw template")],
    });
  });

  it("reports a missing or signed-out GitHub CLI", async () => {
    const gh = new FakeGitHub();
    gh.installed = false;
    const harness = await templateCopy(gh);
    expect(((await harness.api("GET", "/api/github")).json as GitHubResponse).cli).toBe("missing");
    gh.installed = true;
    gh.login = null;
    const status = (await harness.api("GET", "/api/github")).json as GitHubResponse;
    expect(status).toMatchObject({ cli: "signed-out", owners: [] });
  });

  it("creates a private repo, keeps the template as upstream and pushes", async () => {
    const gh = new FakeGitHub();
    const harness = await templateCopy(gh);
    const before = (await harness.api("GET", "/api/github")).json as GitHubResponse;
    expect(before).toMatchObject({
      cli: "ready",
      owners: ["octo", "acme"],
      originIsTemplate: true,
      hasCommits: true,
      suggestedName: "my-app",
    });

    const { status, json } = await harness.api("POST", "/api/github/create", {
      owner: "acme",
      name: "notes",
      visibility: "private",
    });
    expect(status).toBe(200);
    expect((json as RepoActionResponse & { ok: true }).github.repo).toEqual({
      name: "acme/notes",
      url: "https://github.com/acme/notes",
    });
    expect(gh.created).toEqual([
      { repo: { owner: "acme", name: "notes", visibility: "private" }, push: true },
    ]);
    expect(Object.fromEntries(await remotes(harness.root))).toEqual({
      origin: "https://github.com/acme/notes.git",
      upstream: `https://github.com/${TEMPLATE}.git`,
    });
    expect(await githubStep(harness)).toMatchObject({ status: "done" });
  });

  it("drops the template origin when upstream already exists", async () => {
    const harness = await templateCopy(new FakeGitHub());
    await git(harness.root, "remote", "add", "upstream", "https://github.com/someone/fork.git");
    await harness.api("POST", "/api/github/create", {
      owner: "octo",
      name: "notes",
      visibility: "public",
    });
    expect(Object.fromEntries(await remotes(harness.root))).toEqual({
      origin: "https://github.com/octo/notes.git",
      upstream: "https://github.com/someone/fork.git",
    });
  });

  it("refuses to replace an origin that isn't the template", async () => {
    const gh = new FakeGitHub();
    const harness = await templateCopy(gh, "https://gitlab.com/acme/notes.git");
    const { status, json } = await harness.api("POST", "/api/github/create", {
      owner: "octo",
      name: "notes",
      visibility: "private",
    });
    expect(status).toBe(422);
    expect((json as RepoActionResponse & { ok: false }).error).toContain("gitlab.com");
    expect(gh.created).toEqual([]);
  });

  it("passes on gh's own reason when creating fails", async () => {
    const gh = new FakeGitHub();
    gh.failCreate = "GraphQL: Name already exists on this account (createRepository)\n";
    const harness = await templateCopy(gh);
    const { status, json } = await harness.api("POST", "/api/github/create", {
      owner: "octo",
      name: "notes",
      visibility: "private",
    });
    expect(status).toBe(422);
    expect(json).toEqual({
      ok: false,
      error: "GraphQL: Name already exists on this account (createRepository)",
    });
  });

  it("links an existing repo, but never the template itself", async () => {
    const gh = new FakeGitHub();
    gh.existing.set("acme/notes", "git@github.com:acme/notes.git");
    const harness = await templateCopy(gh);

    const template = await harness.api("POST", "/api/github/link", { repo: TEMPLATE });
    expect(template.status).toBe(422);
    const missing = await harness.api("POST", "/api/github/link", { repo: "acme/nope" });
    expect((missing.json as RepoActionResponse & { ok: false }).error).toContain("acme/nope");

    const linked = await harness.api("POST", "/api/github/link", {
      repo: "https://github.com/acme/notes",
    });
    expect(linked.status).toBe(200);
    expect((await remotes(harness.root)).get("origin")).toBe("git@github.com:acme/notes.git");
    expect(await githubStep(harness)).toMatchObject({ status: "done" });
  });

  it("rejects names GitHub wouldn't accept", async () => {
    const harness = await templateCopy(new FakeGitHub());
    const { status } = await harness.api("POST", "/api/github/create", {
      owner: "octo",
      name: "my notes; rm -rf",
      visibility: "private",
    });
    expect(status).toBe(400);
  });
});
