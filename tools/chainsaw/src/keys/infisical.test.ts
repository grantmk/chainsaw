import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fakeFetch, on, type FakeCall } from "./fake-fetch.ts";
import {
  BOOTSTRAP_ENV,
  BOOTSTRAP_PATH,
  createInfisical,
  InfisicalError,
  readProjectFile,
  writeProjectFile,
  type InfisicalIdentity,
} from "./infisical.ts";
import { fileStore, keychainStore, memoryStore } from "./store.ts";

const identity: InfisicalIdentity = {
  domain: "https://app.infisical.com",
  clientId: "client-id",
  clientSecret: "client-secret",
};
const HOST = "app.infisical.com";
const login = on(`POST ${HOST}/api/v1/auth/universal-auth/login`, {
  json: { accessToken: "tok", expiresIn: 7200, tokenType: "Bearer" },
});

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("missing");
  return value;
};

const json = (call: FakeCall) => JSON.parse(call.body) as Record<string, unknown>;

describe("Infisical client", () => {
  it("logs in with the identity once and sends its token", async () => {
    const { fetch, calls } = fakeFetch(
      login,
      on(`GET ${HOST}/api/v4/secrets`, { json: { secrets: [], imports: [] } }),
    );
    const client = createInfisical(identity, { fetch });
    await client.names("p1");
    await client.names("p1");
    const logins = calls.filter((c) => c.url.pathname.endsWith("/login"));
    expect(logins).toHaveLength(1);
    expect(json(must(logins[0]))).toEqual({ clientId: "client-id", clientSecret: "client-secret" });
    expect(calls.at(-1)?.headers.get("authorization")).toBe("Bearer tok");
  });

  it("explains a rejected identity and a missing permission", async () => {
    const bad = createInfisical(identity, {
      fetch: fakeFetch(
        on(`POST ${HOST}/api/v1/auth/universal-auth/login`, {
          status: 401,
          json: { message: "Invalid credentials" },
        }),
      ).fetch,
    });
    const refused = await bad.login().then(
      () => new Error("signed in"),
      (e: unknown) => e as Error,
    );
    expect(refused).toMatchObject({ code: "bad-identity" });
    // An identity made in the other region is refused the same way: say so.
    expect(refused.message).toMatch(/region/);

    const denied = createInfisical(identity, {
      fetch: fakeFetch(
        login,
        on(`GET ${HOST}/api/v1/projects`, { json: { projects: [], totalCount: 0 } }),
        on(`POST ${HOST}/api/v1/projects`, { status: 403, json: { message: "Forbidden" } }),
      ).fetch,
    });
    const error = await denied.findOrCreateProject("my-app", "My App").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(InfisicalError);
    expect(error).toMatchObject({ code: "no-permission" });
    expect((error as Error).message).not.toMatch(/client-secret/);
  });

  it("reports an unreachable Infisical plainly", async () => {
    const client = createInfisical(identity, {
      fetch: () => Promise.reject(new TypeError("fetch failed")),
    });
    await expect(client.login()).rejects.toMatchObject({ code: "unreachable" });
  });

  it("finds the app's project by slug, and creates it when missing", async () => {
    const existing = fakeFetch(
      login,
      on(`GET ${HOST}/api/v1/projects`, {
        json: {
          projects: [
            { id: "other", name: "Other", slug: "other" },
            { id: "p1", name: "My App", slug: "my-app" },
          ],
          totalCount: 2,
        },
      }),
    );
    expect(
      await createInfisical(identity, existing).findOrCreateProject("my-app", "My App"),
    ).toEqual({ id: "p1", name: "My App" });
    expect(
      existing.calls.some((c) => c.method === "POST" && c.url.pathname === "/api/v1/projects"),
    ).toBe(false);

    const fresh = fakeFetch(
      login,
      on(`GET ${HOST}/api/v1/projects`, { json: { projects: [], totalCount: 0 } }),
      on(`POST ${HOST}/api/v1/projects`, (call) => ({
        json: { project: { id: "new", name: json(call).projectName, slug: json(call).slug } },
      })),
    );
    expect(await createInfisical(identity, fresh).findOrCreateProject("my-app", "My App")).toEqual({
      id: "new",
      name: "My App",
    });
    const created = must(
      fresh.calls.find((c) => c.method === "POST" && c.url.pathname === "/api/v1/projects"),
    );
    expect(json(created)).toMatchObject({
      projectName: "My App",
      slug: "my-app",
      type: "secret-manager",
      shouldCreateDefaultEnvs: true,
    });
  });

  it("makes the bootstrap folder, and accepts one that already exists", async () => {
    let exists = false;
    const { fetch, calls } = fakeFetch(
      login,
      on(`POST ${HOST}/api/v2/folders`, () => {
        if (exists)
          return { status: 400, json: { message: "Folder with name 'bootstrap' already exists" } };
        exists = true;
        return { json: { folder: { id: "f" } } };
      }),
    );
    const client = createInfisical(identity, { fetch });
    await client.ensureFolder("p1");
    await client.ensureFolder("p1");
    const body = json(must(calls.find((c) => c.url.pathname === "/api/v2/folders")));
    expect(body).toEqual({ projectId: "p1", environment: "prod", name: "bootstrap", path: "/" });
  });

  it("upserts keys into prod /bootstrap in one call", async () => {
    const { fetch, calls } = fakeFetch(
      login,
      on(`PATCH ${HOST}/api/v4/secrets/batch`, { json: { secrets: [] } }),
    );
    await createInfisical(identity, { fetch }).upsert("p1", { A: "1", B: "two\nlines" });
    const body = json(must(calls.at(-1)));
    expect(BOOTSTRAP_ENV).toBe("prod");
    expect(BOOTSTRAP_PATH).toBe("/bootstrap");
    expect(body).toEqual({
      projectId: "p1",
      environment: "prod",
      secretPath: "/bootstrap",
      mode: "upsert",
      secrets: [
        { secretKey: "A", secretValue: "1" },
        { secretKey: "B", secretValue: "two\nlines", skipMultilineEncoding: true },
      ],
    });
  });

  it("lists stored names without asking for values, and reads values when asked", async () => {
    const { fetch, calls } = fakeFetch(
      login,
      on(`GET ${HOST}/api/v4/secrets`, (call) => ({
        json: {
          secrets: [
            {
              secretKey: "A",
              secretValue: call.url.searchParams.get("viewSecretValue") === "false" ? "" : "1",
            },
            { secretKey: "B", secretValue: "2" },
          ],
          imports: [],
        },
      })),
    );
    const client = createInfisical(identity, { fetch });
    expect(await client.names("p1")).toEqual(["A", "B"]);
    const query = must(calls.at(-1)).url.searchParams;
    expect(Object.fromEntries(query)).toMatchObject({
      projectId: "p1",
      environment: "prod",
      secretPath: "/bootstrap",
      viewSecretValue: "false",
    });
    expect(await client.values("p1", ["A"])).toEqual({ A: "1" });
  });

  it("treats a missing bootstrap folder as no names yet", async () => {
    const { fetch } = fakeFetch(
      login,
      on(`GET ${HOST}/api/v4/secrets`, {
        status: 404,
        json: { message: "Folder with path '/bootstrap' in environment 'prod' was not found" },
      }),
    );
    expect(await createInfisical(identity, { fetch }).names("p1")).toEqual([]);
  });
});

describe(".infisical.yaml", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("round-trips the project in the CLI's format", async () => {
    dir = await mkdtemp(join(tmpdir(), "infisical-"));
    expect(await readProjectFile(dir)).toBeNull();
    await writeProjectFile(dir, { domain: "https://eu.infisical.com", projectId: "p1" });
    const text = await readFile(join(dir, ".infisical.yaml"), "utf8");
    expect(text).toContain("project-id: p1");
    expect(text).toContain("domain: https://eu.infisical.com");
    expect(await readProjectFile(dir)).toEqual({
      domain: "https://eu.infisical.com",
      projectId: "p1",
    });
  });
});

describe("credential stores", () => {
  it("the keychain requires Secret Service on Linux, never the kernel keyring lost at reboot", async () => {
    const options: unknown[] = [];
    const store = keychainStore("svc", "acct", (service, account, opts) => {
      options.push({ service, account, opts });
      return { getPassword: () => null, setPassword: () => undefined, deletePassword: () => true };
    });
    await store.get();
    expect(options).toEqual([
      { service: "svc", account: "acct", opts: { linux: { store: "secret-service" } } },
    ]);
  });

  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("memory store keeps one value", async () => {
    const store = memoryStore();
    expect(await store.get()).toBeNull();
    await store.set("v");
    expect(await store.get()).toBe("v");
    await store.delete();
    expect(await store.get()).toBeNull();
  });

  it("file store writes only for the owner", async () => {
    dir = await mkdtemp(join(tmpdir(), "store-"));
    const path = join(dir, "nested", "infisical.json");
    const store = fileStore(path);
    expect(store.kind).toBe("file");
    await store.set("secret");
    expect(await store.get()).toBe("secret");
    if (process.platform !== "win32") expect((await stat(path)).mode & 0o777).toBe(0o600);
    await store.delete();
    expect(await store.get()).toBeNull();
    await store.delete();
  });
});
