// Runs against real tmux on a throwaway socket; skipped where tmux isn't installed.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { tempRoot } from "./test-helpers.ts";
import { tmuxAvailable, TmuxMultiplexer } from "./terminals/tmux.ts";

const run = promisify(execFile);
const socket = `chainsaw-test-${randomBytes(3).toString("hex")}`;
const { root, cleanup } = await tempRoot();
const tmux = new TmuxMultiplexer({ root, socket });

afterAll(async () => {
  await run("tmux", ["-L", socket, "kill-server"]).catch(() => undefined);
  // kill-server leaves the socket file behind.
  const dir = join(process.env.TMUX_TMPDIR ?? "/tmp", `tmux-${String(process.getuid?.() ?? 0)}`);
  await rm(join(dir, socket), { force: true });
  await cleanup();
});

async function screen(name: string): Promise<string> {
  const { stdout } = await run("tmux", ["-L", socket, "capture-pane", "-p", "-t", name]);
  return stdout;
}

async function eventually(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 50; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timed out");
}

describe.skipIf(!(await tmuxAvailable()))("TmuxMultiplexer", () => {
  let name = "";

  it("creates a labelled session in the repo folder", async () => {
    name = await tmux.create("Idea");
    const sessions = await tmux.list();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      name,
      label: "Idea",
      busy: false,
      attachCommand: `tmux -L ${socket} attach -t ${name}`,
    });
    const { stdout } = await run("tmux", [
      "-L",
      socket,
      "display-message",
      "-p",
      "-t",
      name,
      "#{pane_current_path}",
    ]);
    expect(stdout.trim()).toBe(root);
  });

  it("types text without pressing Enter", async () => {
    await tmux.type(name, "echo typed-$((40+2))");
    await eventually(async () => (await screen(name)).includes("echo typed-$((40+2))"));
    expect(await screen(name)).not.toContain("typed-42");
  });

  it("shows the session through an attached pty, and survives detaching", async () => {
    const attachment = await tmux.attach(name, { cols: 100, rows: 30 });
    let output = "";
    attachment.pty.onData((data) => (output += data));
    attachment.pty.write("\r");
    await eventually(() => Promise.resolve(output.includes("typed-42")));
    attachment.detach();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await tmux.list()).map((s) => s.name)).toEqual([name]);
  });

  it("renames, and refuses sessions that aren't this checkout's", async () => {
    await tmux.rename(name, "Kickoff");
    expect((await tmux.list())[0]?.label).toBe("Kickoff");
    await expect(tmux.kill("someone-elses-session")).rejects.toThrow(/not one of/);
  });

  it("ends a session", async () => {
    await tmux.kill(name);
    expect(await tmux.list()).toEqual([]);
  });
});
