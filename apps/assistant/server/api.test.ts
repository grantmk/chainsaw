import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deriveIdentity } from "@chainsaw/config/app";
import type {
  AgentsResponse,
  ConfigResponse,
  Details,
  SaveResponse,
  StepStatus,
} from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

let h: Harness;
let bin: string;
beforeAll(async () => {
  bin = await mkdtemp(join(tmpdir(), "agents-"));
  for (const command of ["codex", "claude"]) {
    // npm installs agents on Windows as claude.cmd etc., found through PATHEXT.
    const file = join(bin, process.platform === "win32" ? `${command}.cmd` : command);
    await writeFile(file, process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\n");
    await chmod(file, 0o755);
  }
  h = await startHarness({ path: bin });
});
afterAll(async () => h?.stop());

const details: Details = {
  name: "Acme Notes",
  description: "Notes that sync everywhere.",
  destinations: ["ios", "web"],
  ...deriveIdentity({ name: "Acme Notes", org: "com.acme", domain: "acme.app" }),
};

describe("Details step", () => {
  it("reads the template config and flags its placeholders", async () => {
    const { json } = await h.api("GET", "/api/config");
    const config = json as ConfigResponse;
    expect(config.ok).toBe(true);
    if (config.ok) expect(config.placeholders.map((p) => p.field)).toContain("name");
  });

  it("is not done while the template's values remain", async () => {
    const steps = (await h.api("GET", "/api/steps")).json as StepStatus[];
    expect(steps[0]).toMatchObject({ id: "details", status: "todo" });
    expect(steps[0]?.reasons.join(" ")).toMatch(/My App/);
    // Look, Servers, Provision, Ship.
    expect(steps.filter((s) => s.status === "coming").map((s) => s.id)).toEqual([
      "look",
      "servers",
      "provision",
      "ship",
    ]);
  });

  it("rejects invalid details with every problem, without touching the file", async () => {
    const before = await readFile(join(h.root, "chainsaw.config.ts"), "utf8");
    const bad = { ...details, name: "x".repeat(31), bundleId: "not a bundle id" };
    const { status, json } = await h.api("PUT", "/api/config/details", bad);
    expect(status).toBe(422);
    const paths = (json as SaveResponse & { ok: false }).issues.map((i) => i.path);
    expect(paths).toEqual(expect.arrayContaining(["name", "bundleId"]));
    expect(await readFile(join(h.root, "chainsaw.config.ts"), "utf8")).toBe(before);
  });

  it("writes the file and keeps its comments", async () => {
    const { status, json } = await h.api("PUT", "/api/config/details", details);
    expect(status).toBe(200);
    const saved = json as SaveResponse;
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.changed).toEqual(expect.arrayContaining(["name", "destinations"]));
    const file = await readFile(join(h.root, "chainsaw.config.ts"), "utf8");
    expect(file).toContain('name: "Acme Notes"');
    expect(file).toContain('destinations: ["ios", "web"]');
    expect(file).toContain("// App identity: the one file to edit");
    expect(file).toContain('posthogRegion: "eu", // "us" | "eu"');
  });

  it("is done once the details are real", async () => {
    const steps = (await h.api("GET", "/api/steps")).json as StepStatus[];
    expect(steps[0]).toMatchObject({ id: "details", status: "done", reasons: [] });
  });

  it("reports nothing changed when saving the same details again", async () => {
    const saved = (await h.api("PUT", "/api/config/details", details)).json as SaveResponse;
    expect(saved.ok && saved.changed).toEqual([]);
  });
});

describe("Idea step", () => {
  it("is done when docs/SPEC.md exists", async () => {
    let steps = (await h.api("GET", "/api/steps")).json as StepStatus[];
    expect(steps.find((s) => s.id === "idea")).toMatchObject({ id: "idea", status: "todo" });
    await mkdir(join(h.root, "docs"), { recursive: true });
    await writeFile(join(h.root, "docs/SPEC.md"), "# Spec\n");
    steps = (await h.api("GET", "/api/steps")).json as StepStatus[];
    expect(steps.find((s) => s.id === "idea")).toMatchObject({ id: "idea", status: "done" });
  });

  it("can be skipped explicitly", async () => {
    expect((await h.api("PUT", "/api/steps/look/skipped", { skipped: true })).status).toBe(204);
    expect((await h.api("PUT", "/api/steps/nope/skipped", { skipped: true })).status).toBe(400);
  });
});

describe("agents and hand-off", () => {
  it("detects agents on PATH and defaults to Claude Code", async () => {
    const agents = (await h.api("GET", "/api/agents")).json as AgentsResponse;
    expect(agents.installed.map((a) => a.id)).toEqual(["claude", "codex"]);
    expect(agents.chosen).toBe("claude");
  });

  it("remembers the chosen agent", async () => {
    await h.api("PUT", "/api/agents/chosen", { id: "codex" });
    const agents = (await h.api("GET", "/api/agents")).json as AgentsResponse;
    expect(agents.chosen).toBe("codex");
    const state = await readFile(join(h.root, ".chainsaw/assistant.json"), "utf8");
    expect(state).toContain('"agent": "codex"');
  });

  it("types the agent command into a new terminal without pressing Enter", async () => {
    const { status, json } = await h.api("POST", "/api/agents/hand-off", {
      prompt: "/chainsaw-kickoff it's a notes app",
      label: "Idea",
    });
    expect(status).toBe(201);
    const { name } = json as { name: string };
    const session = h.multiplexer.sessions.get(name);
    expect(session?.label).toBe("Idea");
    expect(session?.typed).toBe(`codex '/chainsaw-kickoff it'\\''s a notes app'`);
    expect(session?.typed).not.toMatch(/[\r\n]/);
  });
});

describe("terminals", () => {
  it("creates, renames and ends sessions", async () => {
    const { json } = await h.api("POST", "/api/terminals", { label: "Dev", text: "pnpm dev" });
    const { name } = json as { name: string };
    expect(h.multiplexer.sessions.get(name)?.typed).toBe("pnpm dev");
    expect((await h.api("PATCH", `/api/terminals/${name}`, { label: "Server" })).status).toBe(204);
    expect(h.multiplexer.sessions.get(name)?.label).toBe("Server");
    expect((await h.api("DELETE", `/api/terminals/${name}`)).status).toBe(204);
    expect(h.multiplexer.sessions.has(name)).toBe(false);
  });

  it("rejects invalid input with 400", async () => {
    expect((await h.api("POST", "/api/terminals", { label: "" })).status).toBe(400);
  });
});
