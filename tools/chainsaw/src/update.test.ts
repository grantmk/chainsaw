import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { update, type UpdateSteps } from "./update.ts";

const run = promisify(execFile);
const git = async (args: string[], cwd: string) =>
  (await run("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd }))
    .stdout;

let dir = "";
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function write(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

async function commit(root: string, files: Record<string, string>, message: string) {
  await write(root, files);
  await git(["add", "."], root);
  await git(["commit", "-q", "-m", message], root);
}

/** A template repo and an app cloned from it, with the template as `upstream`. */
async function templateAndApp(): Promise<{ template: string; app: string }> {
  dir = await mkdtemp(join(tmpdir(), "update-"));
  const template = join(dir, "template");
  await git(["init", "-q", "-b", "main", template], dir);
  // Real apps get LF from .gitattributes; these throwaway repos have none (Git for Windows: CRLF).
  await git(["config", "core.autocrlf", "false"], template);
  await commit(
    template,
    {
      "apps/api/src/auth.ts": "auth v1\n",
      "chainsaw.config.ts": "My App\n",
      "pnpm-lock.yaml": "lock: template v1\n",
    },
    "template v1",
  );
  const app = join(dir, "app");
  await git(["clone", "-q", "-c", "core.autocrlf=false", "-o", "upstream", template, app], dir);
  await git(["config", "user.name", "t"], app);
  await git(["config", "user.email", "t@example.com"], app);
  return { template, app };
}

/** Stand-ins for `pnpm install` and `pnpm check`: pnpm install rewrites a conflicted lock file. */
function steps(checkPasses = true): UpdateSteps & { ran: string[] } {
  const ran: string[] = [];
  return {
    ran,
    install: async (root) => {
      ran.push("install");
      const lock = join(root, "pnpm-lock.yaml");
      if ((await readFile(lock, "utf8")).includes("<<<<<<<"))
        await writeFile(lock, "lock: merged\n");
    },
    check: () => {
      ran.push("check");
      return Promise.resolve(checkPasses);
    },
  };
}

describe("chainsaw update (ADR 0031)", () => {
  it("merges the template's changes alongside the app's own, after install and check", async () => {
    const { template, app } = await templateAndApp();
    await commit(app, { "chainsaw.config.ts": "Acme Notes\n", "src/notes.ts": "notes\n" }, "app");
    await commit(template, { "apps/api/src/auth.ts": "auth v2\n", "tools/new.ts": "new\n" }, "v2");

    const fake = steps();
    const result = await update(app, fake);

    expect(result.status).toBe("updated");
    expect(fake.ran).toEqual(["install", "check"]);
    expect(await readFile(join(app, "apps/api/src/auth.ts"), "utf8")).toBe("auth v2\n");
    expect(await readFile(join(app, "chainsaw.config.ts"), "utf8")).toBe("Acme Notes\n");
    expect(await git(["status", "--porcelain"], app)).toBe("");
    expect(await git(["log", "-1", "--format=%s"], app)).toContain("upstream");
  });

  it("lets pnpm install resolve a conflicted lock file", async () => {
    const { template, app } = await templateAndApp();
    await commit(app, { "pnpm-lock.yaml": "lock: app\n" }, "app dependency");
    await commit(template, { "pnpm-lock.yaml": "lock: template v2\n" }, "template dependency");

    const result = await update(app, steps());

    expect(result.status).toBe("updated");
    expect(await readFile(join(app, "pnpm-lock.yaml"), "utf8")).toBe("lock: merged\n");
  });

  it("stops on other conflicts, saying who owns each file", async () => {
    const { template, app } = await templateAndApp();
    await commit(app, { "apps/api/src/auth.ts": "auth patched by the app\n" }, "local patch");
    await commit(template, { "apps/api/src/auth.ts": "auth v2\n" }, "v2");

    const fake = steps();
    const result = await update(app, fake);

    expect(result).toMatchObject({
      status: "conflicts",
      conflicts: [{ path: "apps/api/src/auth.ts", owner: "template" }],
    });
    expect(fake.ran).toEqual([]);
    expect(await git(["diff", "--name-only", "--diff-filter=U"], app)).toContain("auth.ts");
  });

  it("leaves the merge uncommitted when the check fails", async () => {
    const { template, app } = await templateAndApp();
    await commit(template, { "apps/api/src/auth.ts": "auth v2\n" }, "v2");

    const result = await update(app, steps(false));

    expect(result.status).toBe("check-failed");
    expect(await git(["rev-parse", "-q", "--verify", "MERGE_HEAD"], app)).not.toBe("");
  });

  it("says when there's nothing new", async () => {
    const { app } = await templateAndApp();
    expect((await update(app, steps())).status).toBe("up-to-date");
  });

  it("refuses uncommitted changes, and a folder without upstream", async () => {
    const { app } = await templateAndApp();
    await writeFile(join(app, "chainsaw.config.ts"), "unsaved\n");
    await expect(update(app, steps())).rejects.toThrow(/uncommitted/);
    await git(["checkout", "--", "."], app);
    await git(["remote", "remove", "upstream"], app);
    await expect(update(app, steps())).rejects.toThrow(/upstream/);
  });
});
