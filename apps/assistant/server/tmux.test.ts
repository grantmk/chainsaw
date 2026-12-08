// Runs against real tmux (psmux on Windows) on a throwaway socket; skipped where it isn't installed.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { removeSocketFile, tempRoot } from "./test-helpers.ts";
import { findTmux, TmuxMultiplexer } from "./terminals/tmux.ts";

const run = promisify(execFile);
const socket = `chainsaw-test-${randomBytes(3).toString("hex")}`;
const { root, cleanup } = await tempRoot();
const program = await findTmux();
const bin = program?.path ?? "tmux";
const maybeTmux = program ? new TmuxMultiplexer({ root, program, socket }) : null;
// PowerShell (psmux on Windows) has no $((…)); $(…) evaluates the sum there.
const sum = process.platform === "win32" ? "$(40+2)" : "$((40+2))";

afterAll(async () => {
  await run(bin, ["-L", socket, "kill-server"]).catch(() => undefined);
  await removeSocketFile(socket);
  await cleanup();
});

async function screen(name: string): Promise<string> {
  const { stdout } = await run(bin, ["-L", socket, "capture-pane", "-p", "-t", name]);
  return stdout;
}

async function eventually(check: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("timed out");
}

describe.skipIf(!maybeTmux)("TmuxMultiplexer", () => {
  const tmux = maybeTmux ?? new TmuxMultiplexer({ root, program: { name: "tmux", path: bin } });
  let name = "";

  it("creates a labelled session in the repo folder", async () => {
    name = await tmux.create("Idea");
    const sessions = await tmux.list();
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({
      name,
      label: "Idea",
      busy: false,
      attachCommand: `${program?.name ?? "tmux"} -L ${socket} attach -t ${name}`,
    });
    const { stdout } = await run(bin, [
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
    await tmux.type(name, `echo typed-${sum}`);
    await eventually(async () => (await screen(name)).includes(`echo typed-${sum}`));
    expect(await screen(name)).not.toContain("typed-42");
  });

  it("shows the session through an attached pty, and survives detaching", async () => {
    const attachment = await tmux.attach(name, { cols: 100, rows: 30 });
    let output = "";
    attachment.pty.onData((data) => (output += data));
    // Press Enter only once the client has drawn the pane: written sooner, psmux on a busy Windows
    // machine can drop it before the client is attached (as a person, you'd see the screen first).
    await eventually(() => Promise.resolve(output.includes("echo typed-")));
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
