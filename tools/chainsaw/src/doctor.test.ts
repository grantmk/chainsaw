import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { TEMPLATE_REPO } from "@chainsaw/config";
import { afterEach, describe, expect, it } from "vitest";
import { appRepoNote } from "./doctor.ts";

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
