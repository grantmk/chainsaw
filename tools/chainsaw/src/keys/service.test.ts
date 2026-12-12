import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig } from "@chainsaw/config/app";
import { fakeFetch } from "./fake-fetch.ts";
import { fakeInfisical, fakeInfisicalState, fakeKeyServices } from "./fake-services.ts";
import { INFISICAL_REGIONS, PROJECT_FILE } from "./infisical.ts";
import { createKeys, KEYS_CHECK, NotConnectedError, SHARED_PROJECT } from "./service.ts";
import { layeredStore, memoryStore, type CredentialStore } from "./store.ts";
import { writeFile } from "node:fs/promises";

const config = {
  name: "Budgetly",
  slug: "budgetly",
  posthogRegion: "us",
  destinations: ["web"],
} as unknown as AppConfig;
const identity = { domain: INFISICAL_REGIONS.us, clientId: "id", clientSecret: "good-secret" };

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "keys-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function setup() {
  const state = fakeInfisicalState();
  const { fetch, calls } = fakeFetch(...fakeInfisical(state), ...fakeKeyServices());
  const store = memoryStore();
  return { state, calls, store, fetch, keys: createKeys({ root, store, fetch }) };
}

describe("keys service", () => {
  it("connecting makes the project and folder, keeps the identity and writes .infisical.yaml", async () => {
    const { state, store, keys } = setup();
    expect(await keys.connection()).toBeNull();
    const project = await keys.connect(identity, config);
    expect(project).toEqual({ id: "proj-1", name: "Budgetly" });
    expect(state.folders.has("proj-1:bootstrap")).toBe(true);
    expect(JSON.parse((await store.get()) ?? "")).toEqual(identity);
    expect(await readFile(join(root, PROJECT_FILE), "utf8")).toContain("project-id: proj-1");
    expect(await keys.connection()).toEqual({
      domain: INFISICAL_REGIONS.us,
      projectId: "proj-1",
      storedIn: "memory",
    });

    // Connecting again reuses the projects (the app's and the shared one) and folders.
    await keys.connect(identity, config);
    expect(state.projects).toHaveLength(2);
  });

  it("a rejected identity is never stored", async () => {
    const { store, keys } = setup();
    await expect(keys.connect({ ...identity, clientSecret: "bad" }, config)).rejects.toMatchObject({
      code: "bad-identity",
    });
    expect(await store.get()).toBeNull();
  });

  it("reads one saved key's values back for the server's own use, or null when it isn't all there", async () => {
    const { keys } = setup();
    expect(await keys.read("hetzner")).toBeNull();
    await keys.connect(identity, config);
    expect(await keys.read("hetzner")).toBeNull();
    await keys.save("hetzner", { HCLOUD_TOKEN: "good-hz" }, config);
    expect(await keys.read("hetzner")).toEqual({ HCLOUD_TOKEN: "good-hz" });
    expect(await keys.read("nonsense")).toBeNull();
  });

  it("keeps account-wide keys in one shared project and the GitHub key in the app's own", async () => {
    const { state, keys } = setup();
    await keys.connect(identity, config);
    expect(state.projects.map((p) => p.slug)).toEqual(["budgetly", SHARED_PROJECT.slug]);
    expect(state.folders.has("proj-2:bootstrap")).toBe(true);
    await keys.save("hetzner", { HCLOUD_TOKEN: "good-h" }, config);
    await keys.save("github", { GITHUB_TOKEN: "good-g" }, config);
    expect([...(state.secrets.get("proj-2")?.keys() ?? [])]).toEqual(["HCLOUD_TOKEN"]);
    expect([...(state.secrets.get("proj-1")?.keys() ?? [])]).toEqual(["GITHUB_TOKEN"]);
    expect((await keys.stored()).sort()).toEqual(["GITHUB_TOKEN", "HCLOUD_TOKEN"]);
    expect(await keys.read("github")).toEqual({ GITHUB_TOKEN: "good-g" });
  });

  it("a second app connects with the sign-in already on this computer and finds the shared keys working", async () => {
    const { state, store, keys, fetch } = setup();
    await keys.connect(identity, config);
    await keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config);
    await keys.save("github", { GITHUB_TOKEN: "good-g" }, config);

    const second = await mkdtemp(join(tmpdir(), "keys-second-"));
    try {
      const notes = { ...config, name: "Notes", slug: "notes" };
      const other = createKeys({ root: second, store, fetch });
      expect(await other.connection()).toBeNull();
      expect(await other.savedSignIn()).toEqual({ domain: INFISICAL_REGIONS.us });
      await other.connect(null, notes);
      expect(state.projects.map((p) => p.slug)).toEqual(["budgetly", SHARED_PROJECT.slug, "notes"]);
      const check = await other.checkAll(notes);
      expect(check.results.posthog?.ok).toBe(true);
      // GitHub's token belongs to the first app's repository.
      expect(check.results.github).toBeUndefined();
    } finally {
      await rm(second, { recursive: true, force: true });
    }
  });

  it("connecting without pasting needs a sign-in saved on this computer", async () => {
    const { keys } = setup();
    expect(await keys.savedSignIn()).toBeNull();
    await expect(keys.connect(null, config)).rejects.toThrow(
      "There's no Infisical sign-in on this computer yet: paste the client ID and secret.",
    );
  });

  it("after Forget, a different identity looks the shared project up again", async () => {
    const { calls, keys } = setup();
    const lookups = () =>
      calls.filter((c) => c.method === "GET" && c.url.pathname === "/api/v1/projects").length;
    await keys.connect(identity, config);
    await keys.stored();
    const before = lookups();
    await keys.forget();
    await keys.connect({ ...identity, clientId: "another-identity" }, config);
    expect(lookups()).toBeGreaterThan(before + 1);
  });

  it("a sign-in changed by another app's window is noticed without reconnecting", async () => {
    const { calls, store, keys } = setup();
    const lookups = () =>
      calls.filter((c) => c.method === "GET" && c.url.pathname === "/api/v1/projects").length;
    await keys.connect(identity, config);
    await keys.stored();
    const before = lookups();
    await keys.stored();
    expect(lookups()).toBe(before);
    await store.set(JSON.stringify({ ...identity, clientId: "set-by-another-app" }));
    await keys.stored();
    expect(lookups()).toBe(before + 1);
  });

  it("counts a key as saved only where it's kept", async () => {
    const { state, keys } = setup();
    await keys.connect(identity, config);
    // A copy left in the app's own project (from before keys were shared) isn't read.
    state.secrets.set("proj-1", new Map([["HCLOUD_TOKEN", "good-old"]]));
    expect(await keys.stored()).toEqual([]);
    expect(await keys.read("hetzner")).toBeNull();
  });

  it("an app connected in another region than this computer's sign-in counts as not connected", async () => {
    const { keys } = setup();
    await keys.connect(identity, config);
    await writeFile(
      join(root, PROJECT_FILE),
      `version: 1\ngeneral:\n  domain: ${INFISICAL_REGIONS.eu}\nsecrets-management:\n  project-id: proj-1\n`,
    );
    expect(await keys.connection()).toBeNull();
    expect(await keys.stored()).toEqual([]);
  });

  it("saving needs a connection", async () => {
    const { keys } = setup();
    await expect(
      keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good" }, config),
    ).rejects.toBeInstanceOf(NotConnectedError);
  });

  it("saves a key to Infisical, checks it, and records the result without the value", async () => {
    const { state, keys } = setup();
    await keys.connect(identity, config);
    const result = await keys.save(
      "posthog",
      { POSTHOG_PERSONAL_API_KEY: " good-phx-123 " },
      config,
    );
    expect(result.ok).toBe(true);
    // Account-wide keys go to the shared project (made second, after the app's own).
    expect(state.secrets.get("proj-2")?.get("POSTHOG_PERSONAL_API_KEY")).toBe("good-phx-123");
    expect(await keys.stored()).toEqual(["POSTHOG_PERSONAL_API_KEY"]);
    const file = await readFile(join(root, KEYS_CHECK), "utf8");
    expect(file).not.toContain("good-phx-123");
    expect((await keys.readCheck()).results.posthog?.ok).toBe(true);

    const bad = await keys.save("hetzner", { HCLOUD_TOKEN: "revoked" }, config);
    expect(bad.ok).toBe(false);
    expect(state.secrets.get("proj-2")?.get("HCLOUD_TOKEN")).toBe("revoked");
  });

  it("checks every saved key the app needs and skips the rest", async () => {
    const { state, keys } = setup();
    await keys.connect(identity, config);
    state.secrets.set(
      "proj-2",
      new Map([
        ["CLOUDFLARE_ACCOUNT_ID", "acc"],
        ["CLOUDFLARE_API_TOKEN", "good-cf"],
        ["ASC_KEY_ID", "apple-isn't-needed-for-web"],
      ]),
    );
    state.secrets.set("proj-1", new Map([["GITHUB_TOKEN", "bad"]]));
    const check = await keys.checkAll(config);
    expect(Object.keys(check.results).sort()).toEqual(["cloudflare", "github"]);
    expect(check.results.cloudflare?.ok).toBe(true);
    expect(check.results.github?.ok).toBe(false);
  });

  it("a stored identity that no longer parses counts as not connected", async () => {
    const store = memoryStore("{not json");
    const keys = createKeys({ root, store, fetch: fakeFetch().fetch });
    expect(await keys.connection()).toBeNull();
  });

  it("results belong to one project: another project starts with none", async () => {
    const { keys } = setup();
    await keys.connect(identity, config);
    await keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config);
    expect((await keys.readCheck()).results.posthog?.ok).toBe(true);
    // The owner connects a different identity, whose project is another one.
    await writeFile(
      join(root, PROJECT_FILE),
      "version: 1\nsecrets-management:\n  project-id: other\n",
    );
    expect((await keys.readCheck()).results).toEqual({});
  });

  it("Check all keys forgets the result of a key no longer saved", async () => {
    const { state, keys } = setup();
    await keys.connect(identity, config);
    await keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config);
    state.secrets.get("proj-2")?.delete("POSTHOG_PERSONAL_API_KEY");
    const check = await keys.checkAll(config);
    expect(check.results.posthog).toBeUndefined();
  });

  it("two keys saved at once both keep their results", async () => {
    const { keys } = setup();
    await keys.connect(identity, config);
    // A save racing Check all keys, and saves racing each other.
    await Promise.all([
      keys.checkAll(config),
      keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config),
      keys.save("hetzner", { HCLOUD_TOKEN: "good-h" }, config),
      keys.save("github", { GITHUB_TOKEN: "good-g" }, config),
      keys.save("digitalocean", { DIGITALOCEAN_TOKEN: "good-d" }, config),
      keys.checkAll(config),
    ]);
    const results = (await keys.readCheck()).results;
    expect(Object.keys(results).sort()).toEqual(["digitalocean", "github", "hetzner", "posthog"]);
    expect(Object.values(results).every((r) => r.ok)).toBe(true);
  });
});

describe("layered store (keychain, then an owner-only file)", () => {
  function flaky(): CredentialStore & { broken: boolean } {
    const inner = memoryStore();
    const s = {
      kind: "keychain" as const,
      broken: false,
      get: () => (s.broken ? Promise.reject(new Error("locked")) : inner.get()),
      set: (v: string) => (s.broken ? Promise.reject(new Error("locked")) : inner.set(v)),
      delete: () => (s.broken ? Promise.reject(new Error("locked")) : inner.delete()),
      where: () => inner.where(),
    };
    return s;
  }

  it("uses the keychain when it works, and says so", async () => {
    const keychain = flaky();
    const fallback = memoryStore();
    const store = layeredStore(keychain, { ...fallback, kind: "file" });
    await store.set("v");
    expect(await keychain.get()).toBe("v");
    expect(await fallback.get()).toBeNull();
    expect(await store.where()).toBe("keychain");
  });

  it("falls back to the file when the keychain fails, and finds it again later", async () => {
    const keychain = flaky();
    keychain.broken = true;
    const fallbackInner = memoryStore();
    const fallback: CredentialStore = {
      kind: "file",
      get: () => fallbackInner.get(),
      set: (v) => fallbackInner.set(v),
      delete: () => fallbackInner.delete(),
      where: async () => ((await fallbackInner.get()) === null ? null : "file"),
    };
    const store = layeredStore(keychain, fallback);
    await store.set("v");
    expect(await store.where()).toBe("file");
    // A keychain that answers again later doesn't hide the file copy.
    keychain.broken = false;
    expect(await store.get()).toBe("v");
    // And a keychain that's locked at start-up doesn't hide a keychain copy for ever.
    await store.set("w");
    expect(await keychain.get()).toBe("w");
    expect(await fallbackInner.get()).toBeNull();
    keychain.broken = true;
    expect(await store.get()).toBeNull();
    keychain.broken = false;
    expect(await store.get()).toBe("w");
    await store.delete();
    expect(await store.where()).toBeNull();
  });
});
