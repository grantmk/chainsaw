import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  allocatePorts,
  applyPorts,
  claimPorts,
  overlaps,
  portBlock,
  portsOf,
  readRegistry,
  registerPorts,
  takenBy,
  unregisterPorts,
} from "./ports.ts";
import { renderDevEnv } from "./setup-env.ts";

const example = await readFile(new URL("../../../.env.example", import.meta.url), "utf8");
const dir = await mkdtemp(join(tmpdir(), "ports-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("port blocks", () => {
  it("block 0 is the template's defaults; block n adds n to each", () => {
    expect(portBlock(0)).toMatchObject({ POSTGRES_PORT: 5432, PORT: 3000, RCT_METRO_PORT: 8081 });
    expect(portBlock(2)).toMatchObject({ POSTGRES_PORT: 5434, PORT: 3002, RCT_METRO_PORT: 8083 });
  });

  it("skips blocks another project claimed, and ports in use right now", async () => {
    const claimed = new Set(Object.values(portBlock(0)));
    const busy = new Set([portBlock(1).PORT]);
    const ports = await allocatePorts(claimed, (p) => Promise.resolve(!busy.has(p)));
    expect(ports).toEqual(portBlock(2));
  });
});

describe("the .env a project gets", () => {
  it("carries its ports and the URLs that use them", () => {
    const env = renderDevEnv(
      example,
      { slug: "notes", root: "/x/notes", ports: portBlock(3) },
      "secret",
    );
    expect(env).toMatch(/^POSTGRES_PORT=5435$/m);
    expect(env).toMatch(/^DATABASE_URL=postgres:\/\/app:app@localhost:5435\/app$/m);
    expect(env).toMatch(/^SMTP_URL=smtp:\/\/localhost:1028$/m);
    expect(env).toMatch(/^API_URL=http:\/\/localhost:3003$/m);
    // The web app and the admin dashboard both call the API with cookies.
    expect(env).toMatch(/^WEB_ORIGINS=http:\/\/localhost:8084,http:\/\/localhost:5183$/m);
    expect(env).toMatch(/^RCT_METRO_PORT=8084$/m);
    expect(env).toMatch(/^ASSISTANT_PORT=4873$/m);
    expect(env).toMatch(/^ADMIN_PORT=5183$/m);
    expect(env).toMatch(/^SITE_PORT=8093$/m);
    expect(portsOf(env)).toEqual(portBlock(3));
  });

  it("is unchanged by block 0 apart from the secret and project name", () => {
    const env = applyPorts(example, portBlock(0));
    expect(env).toBe(example);
  });

  it("reads defaults for keys an older .env doesn't have", () => {
    expect(portsOf("PORT=3005\n")).toEqual({ ...portBlock(0), PORT: 3005 });
  });
});

describe("the machine-wide registry", () => {
  const path = join(dir, "ports.json");

  it("records projects, forgets deleted folders, and reports overlaps", async () => {
    const a = await mkdtemp(join(dir, "a-"));
    const b = await mkdtemp(join(dir, "b-"));
    await registerPorts(a, portBlock(0), path);
    await registerPorts(b, portBlock(1), path);
    await registerPorts(join(dir, "deleted"), portBlock(5), path);

    const registry = await readRegistry(path);
    expect(Object.keys(registry).sort()).toEqual([a, b].sort());
    expect(takenBy(registry, b)).toEqual(new Set(Object.values(portBlock(0))));
    expect(overlaps(registry, b, portBlock(1))).toEqual([]);
    expect(overlaps(registry, b, { ...portBlock(1), PORT: 3000 })).toEqual([
      `${a} also uses port(s) 3000`,
    ]);
  });

  // Regression: on Windows, git spells the folder C:/Users/… and Node C:\Users\…; the platform check
  // then found its own worktree "also uses" its ports, and couldn't unregister it.
  it("treats git's forward-slash spelling of a Windows folder as the same folder", async () => {
    const own = join(dir, "own-ports.json");
    const folder = await mkdtemp(join(dir, "c-"));
    await registerPorts(folder.replaceAll("\\", "/"), portBlock(7), own);

    const registry = await readRegistry(own);
    expect(overlaps(registry, folder, portBlock(7))).toEqual([]);
    expect(takenBy(registry, folder)).toEqual(new Set());
    await unregisterPorts(folder, own);
    expect(await readRegistry(own)).toEqual({});
  });

  // Regression: two copies bootstrapped at the same moment both read the registry before either
  // wrote to it, and both took block 0 (Windows manual check 6).
  it("gives projects that claim ports at the same moment different blocks", async () => {
    const own = join(dir, "race-ports.json");
    const folders = await Promise.all(
      ["r1-", "r2-", "r3-"].map((prefix) => mkdtemp(join(dir, prefix))),
    );
    const free = () => Promise.resolve(true);
    const claimed = await Promise.all(folders.map((f) => claimPorts(f, own, free)));

    expect(new Set(claimed.map((p) => p.PORT)).size).toBe(3);
    const registry = await readRegistry(own);
    for (const [i, folder] of folders.entries()) expect(registry[folder]).toEqual(claimed[i]);
  });
});
