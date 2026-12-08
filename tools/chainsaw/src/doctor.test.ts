import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { TEMPLATE_REPO } from "@chainsaw/config";
import { afterEach, describe, expect, it } from "vitest";
import { appRepoNote, localPatchNote } from "./doctor.ts";

const run = promisify(execFile);
let dir = "";
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function repoWithOrigin(origin: string | null): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), "doctor-"));
  await run("git", ["init", "-q"], { cwd: dir });
  if (origin) await run("git", ["remote", "add", "origin", origin], { cwd: dir });
  return dir;
}

describe("the app's own GitHub repository (ADR 0030)", () => {
  it("is fine when origin is a GitHub repo other than the template", async () => {
    expect(await appRepoNote(await repoWithOrigin("git@github.com:acme/notes.git"))).toBeNull();
  });

  it("is missing while origin is the template, absent or elsewhere", async () => {
    expect(
      await appRepoNote(await repoWithOrigin(`https://github.com/${TEMPLATE_REPO}.git`)),
    ).toContain("still the chainsaw template");
    await rm(dir, { recursive: true, force: true });
    expect(await appRepoNote(await repoWithOrigin(null))).toContain("no origin remote");
    await rm(dir, { recursive: true, force: true });
    expect(await appRepoNote(await repoWithOrigin("https://gitlab.com/a/b.git"))).toContain(
      "isn't on GitHub",
    );
  });
});

describe("local patches to template-owned files (ADR 0031)", () => {
  const git = (args: string[], cwd: string) =>
    run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd });

  it("lists the app's edits to template files, not its own files", async () => {
    dir = await mkdtemp(join(tmpdir(), "doctor-"));
    const template = join(dir, "template");
    await mkdir(join(template, "apps", "api", "src"), { recursive: true });
    await git(["init", "-q", "-b", "main", template], dir);
    await writeFile(join(template, "apps", "api", "src", "auth.ts"), "auth\n");
    await writeFile(join(template, "chainsaw.config.ts"), "config\n");
    await git(["add", "."], template);
    await git(["commit", "-q", "-m", "template"], template);

    const app = join(dir, "app");
    await git(["clone", "-q", "-o", "upstream", template, app], dir);
    await writeFile(join(app, "apps", "api", "src", "auth.ts"), "patched\n");
    await writeFile(join(app, "chainsaw.config.ts"), "acme\n");
    await mkdir(join(app, "apps", "api", "src", "routes"));
    await writeFile(join(app, "apps", "api", "src", "routes", "notes.ts"), "notes\n");
    await git(["add", "."], app);
    await git(["commit", "-q", "-m", "app"], app);
    await mkdir(join(app, "docs", "adr"), { recursive: true });
    await writeFile(join(app, "docs", "adr", "0031-mine.md"), "an app decision\n"); // uncommitted

    const note = await localPatchNote(app);
    expect(note).toContain("apps/api/src/auth.ts");
    expect(note).toContain("docs/adr/0031-mine.md");
    expect(note).not.toContain("notes.ts");
    expect(note).not.toContain("chainsaw.config.ts");
  });

  it("says nothing without an upstream remote (e.g. the template itself)", async () => {
    expect(await localPatchNote(await repoWithOrigin("git@github.com:acme/notes.git"))).toBeNull();
  });
});
