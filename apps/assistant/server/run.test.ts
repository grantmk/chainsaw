import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import type { PartStatus } from "../shared/api.ts";
import { Runner } from "./run.ts";
import { fakeParts } from "./test-parts.ts";

const PORT = 4931;
let runner: Runner | undefined;
afterEach(async () => {
  await runner?.close();
});

async function make(): Promise<Runner> {
  runner = new Runner(await mkdtemp(join(tmpdir(), "run-")), fakeParts(PORT));
  return runner;
}

async function until(r: Runner, id: string, ok: (p: PartStatus) => boolean): Promise<PartStatus> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const part = (await r.statuses()).find((p) => p.id === id);
    if (part && ok(part)) return part;
    if (Date.now() > deadline) throw new Error(`${id} stuck: ${JSON.stringify(part)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

test("a service starts in the background, shows its links, and stops", async () => {
  const r = await make();
  const before = await until(r, "server", () => true);
  expect(before).toMatchObject({ state: "stopped", links: [], actions: [{ id: "start" }] });

  expect(await r.act("server", "start")).toEqual({ ok: true });
  const running = await until(r, "server", (p) => p.state === "running");
  expect(running.links[0]?.label).toBe("Open the pretend server");
  expect(running.actions.map((a) => a.id)).toEqual(["stop"]);
  expect(running.log).toContain("▶ Getting ready");
  expect(running.log).toContain("listening");

  await r.act("server", "stop");
  await until(r, "server", (p) => p.state === "stopped");
});

test("a failure says so in words and shows what the command printed", async () => {
  const r = await make();
  await r.act("broken", "run");
  const failed = await until(r, "broken", (p) => p.state === "failed");
  expect(failed.error).toMatch(/Trying failed/);
  expect(failed.log).toContain("something went wrong here");
  // It can be tried again.
  expect(failed.actions.map((a) => a.id)).toEqual(["run"]);
});

test("a button that needs another part starts that part first", async () => {
  const r = await make();
  await r.act("needy", "go");
  expect((await until(r, "needy", (p) => p.state === "done")).notice).toBe("Done it.");
  expect((await until(r, "server", () => true)).state).toBe("running");
});

test("something started outside the Assistant isn't stopped from here", async () => {
  const outside = new Runner(await mkdtemp(join(tmpdir(), "run-")), fakeParts(PORT));
  runner = outside;
  await outside.act("server", "start");
  await until(outside, "server", (p) => p.state === "running");
  // A second Assistant sees it running but didn't start it.
  const other = await make();
  runner = outside;
  expect(await other.act("server", "stop")).toMatchObject({ ok: false });
  await other.close();
});

test("unknown buttons are refused", async () => {
  const r = await make();
  expect(await r.act("server", "explode")).toMatchObject({ ok: false });
});

test("a long command is up once its ready line shows, even without a line ending", async () => {
  const r = await make();
  await r.act("window", "start");
  const up = await until(r, "window", (p) => p.state === "running");
  expect(up.log).toContain("Building [==> ] 2/2");
  await r.act("window", "stop");
  await until(r, "window", (p) => p.state === "stopped");
});

test("a check that lists things to do finishes with them, not as a failure", async () => {
  const r = await make();
  await r.act("todo", "run");
  const done = await until(r, "todo", (p) => p.state === "done");
  expect(done).toMatchObject({ error: null, notice: "It found these:" });
  expect(done.log).toContain("something went wrong here");
});

test("a card can say what to do next, worked out each time it's looked at", async () => {
  const r = await make();
  expect((await until(r, "hinted", () => true)).hint).toBe("Looked at 1 time.");
  expect((await until(r, "hinted", () => true)).hint).toBe("Looked at 2 times.");
  expect((await until(r, "server", () => true)).hint).toBeNull();
});

test("a running service restarts, and comes back up", async () => {
  const r = await make();
  await r.act("server", "start");
  await until(r, "server", (p) => p.state === "running");
  await r.restart("server");
  const back = await until(r, "server", (p) => p.state === "running");
  expect(back.log.filter((l) => l === "listening")).toHaveLength(1);
});

test("a stopped service is just started by a restart", async () => {
  const r = await make();
  await r.restart("server");
  expect((await until(r, "server", () => true)).state).toBe("running");
});

test("something started outside the Assistant isn't restarted from here", async () => {
  const outside = new Runner(await mkdtemp(join(tmpdir(), "run-")), fakeParts(PORT));
  runner = outside;
  await outside.act("server", "start");
  await until(outside, "server", (p) => p.state === "running");
  const other = await make();
  runner = outside;
  await expect(other.restart("server")).rejects.toThrow("started outside the Assistant");
  await other.close();
});

test("a long command can hold the next step until it's ready, and a later error shows while it runs", async () => {
  const r = await make();
  await r.act("patient", "start");
  const up = await until(r, "patient", (p) => p.state === "running" && p.error !== null);
  // The last step's error says the step before it ran only after the ready line.
  expect(up.error).toBe("It ran after the ready line.");
  expect(r.running("patient")).toBe(true);
});

test("a long command that ends before its ready line fails the button", async () => {
  const r = await make();
  await r.act("quitter", "start");
  const failed = await until(r, "quitter", (p) => p.state === "failed");
  expect(failed.error).toMatch(/Connecting stopped before it was ready/);
  expect(r.running("quitter")).toBe(false);
});

test("a button that needs a part waits until that part's own steps are done", async () => {
  const r = await make();
  await r.act("needs-patient", "go");
  const done = await until(r, "needs-patient", (p) => p.state === "done" || p.state === "failed");
  expect(done.error).toBeNull();
  expect((await until(r, "patient", () => true)).log).toContain("▶ Saying when it ran");
});

// cmd.exe splits a batch file's arguments at ; , and = unless they're quoted (sdkmanager.bat
// takes "cmake;3.31.6").
test.runIf(process.platform === "win32")(
  "Windows: an argument with a semicolon reaches a .bat script whole",
  async () => {
    const dir = await mkdtemp(join(tmpdir(), "bat-"));
    const script = join(dir, "say.bat");
    await writeFile(script, "@echo off\r\necho got %~1\r\n");
    runner = new Runner(dir, [
      {
        id: "bat",
        kind: "task",
        title: "Batch",
        description: "Runs a .bat script.",
        actions: {
          run: {
            label: "Run",
            primary: true,
            when: "any",
            steps: () => [{ label: "Saying", command: script, args: ["cmake;3.31.6"] }],
          },
        },
      },
    ]);
    await runner.act("bat", "run");
    const done = await until(runner, "bat", (p) => p.state === "done" || p.state === "failed");
    expect(done.log).toContain("got cmake;3.31.6");
  },
);
