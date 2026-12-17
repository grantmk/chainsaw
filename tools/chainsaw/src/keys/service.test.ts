import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppConfig } from "@chainsaw/config/app";
import { KeysError, writeKeysFile } from "./age-key.ts";
import { fakeFetch } from "./fake-fetch.ts";
import { fakeKeyServices } from "./fake-services.ts";
import { createKeys } from "./service.ts";
import { layeredStore, memoryStore, type CredentialStore } from "./store.ts";

const config = {
  name: "Budgetly",
  slug: "budgetly",
  posthogRegion: "us",
  destinations: ["web"],
} as unknown as AppConfig;
const SLUG = config.slug;

let root = "";
let home = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "keys-"));
  home = await mkdtemp(join(tmpdir(), "keys-home-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(home, { recursive: true, force: true });
});

function setup(store = memoryStore(), at = root) {
  const { fetch, calls } = fakeFetch(...fakeKeyServices());
  return { calls, store, fetch, keys: createKeys({ root: at, store, home, fetch }) };
}

async function ready() {
  const s = setup();
  await s.keys.age.create();
  return s;
}

const keysPath = () => join(home, "keys", `${SLUG}.age`);

describe("keys service", () => {
  it("saving needs this computer's key first", async () => {
    const { keys } = setup();
    await expect(
      keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good" }, config),
    ).rejects.toThrow("Make this computer's key first: it locks the app's keys.");
    await expect(keys.stored(SLUG)).rejects.toBeInstanceOf(KeysError);
    expect((await keys.readCheck(SLUG)).results).toEqual({});
  });

  it("saves every key, GitHub's too, in the app's file in the central store, results without values", async () => {
    const { keys } = await ready();
    const result = await keys.save(
      "posthog",
      { POSTHOG_PERSONAL_API_KEY: " good-phx-123 " },
      config,
    );
    expect(result.ok).toBe(true);
    await keys.save("github", { GITHUB_TOKEN: "good-g" }, config);
    expect((await keys.stored(SLUG)).sort()).toEqual(["GITHUB_TOKEN", "POSTHOG_PERSONAL_API_KEY"]);
    expect(await keys.read(SLUG, "posthog")).toEqual({ POSTHOG_PERSONAL_API_KEY: "good-phx-123" });
    expect(await readFile(keysPath(), "utf8")).not.toContain("good-phx-123");
    const check = await readFile(join(home, "keys", `${SLUG}.check.json`), "utf8");
    expect(check).not.toContain("good-phx-123");
    expect((await keys.readCheck(SLUG)).results.posthog?.ok).toBe(true);

    const bad = await keys.save("hetzner", { HCLOUD_TOKEN: "revoked" }, config);
    expect(bad.ok).toBe(false);
    expect(await keys.read(SLUG, "hetzner")).toEqual({ HCLOUD_TOKEN: "revoked" });
  });

  it("reads one saved key back for the server's own use, or null when it isn't all there", async () => {
    const { keys } = await ready();
    expect(await keys.read(SLUG, "hetzner")).toBeNull();
    await keys.save("hetzner", { HCLOUD_TOKEN: "good-hz" }, config);
    expect(await keys.read(SLUG, "hetzner")).toEqual({ HCLOUD_TOKEN: "good-hz" });
    expect(await keys.read(SLUG, "nonsense")).toBeNull();
  });

  it("keeps provisioning's generated values beside the saved keys, and logs without values", async () => {
    const { keys } = await ready();
    await keys.save("hetzner", { HCLOUD_TOKEN: "good-hz" }, config);
    await keys.saveValues(config, { DEPLOY_SSH_PRIVATE_KEY: "-----BEGIN secret" });
    expect(await keys.value(SLUG, "DEPLOY_SSH_PRIVATE_KEY")).toBe("-----BEGIN secret");
    expect(await keys.value(SLUG, "HCLOUD_TOKEN")).toBe("good-hz");
    expect(await keys.value(SLUG, "NOT_SAVED")).toBeUndefined();
    expect(await readFile(keysPath(), "utf8")).not.toContain("BEGIN secret");
    await keys.log(SLUG, "deploy-key: made the deploy key");
    const log = await readFile(join(home, "keys", `${SLUG}.provision.log`), "utf8");
    expect(log).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z deploy-key: made the deploy key\n$/);
  });

  it("another app on this computer has its own file, and can't open this one's", async () => {
    const { store, fetch, keys } = await ready();
    await keys.save("hetzner", { HCLOUD_TOKEN: "good-h" }, config);
    const second = await mkdtemp(join(tmpdir(), "keys-second-"));
    try {
      const other = createKeys({ root: second, store, home, fetch });
      const notes = { ...config, slug: "notes" };
      expect(await other.stored("notes")).toEqual([]);
      await other.save("github", { GITHUB_TOKEN: "good-other" }, notes);
      expect(await other.stored("notes")).toEqual(["GITHUB_TOKEN"]);
      expect(await keys.stored(SLUG)).toEqual(["HCLOUD_TOKEN"]);
      // The same slug from another app is refused, not read.
      await expect(other.stored(SLUG)).rejects.toThrow(/is called budgetly/);
      expect(await other.takenBy(SLUG)).toBe(root);
    } finally {
      await rm(second, { recursive: true, force: true });
    }
  });

  it("checks every saved key the app needs and skips the rest", async () => {
    const { store, keys } = await ready();
    await writeKeysFile(keysPath(), (await store.get()) ?? "", {
      CLOUDFLARE_ACCOUNT_ID: "acc",
      CLOUDFLARE_API_TOKEN: "good-cf",
      ASC_KEY_ID: "apple-isn't-needed-for-web",
      GITHUB_TOKEN: "bad",
    });
    const check = await keys.checkAll(config);
    expect(Object.keys(check.results).sort()).toEqual(["cloudflare", "github"]);
    expect(check.results.cloudflare?.ok).toBe(true);
    expect(check.results.github?.ok).toBe(false);
  });

  it("a key no longer saved loses its result", async () => {
    const { store, keys } = await ready();
    await keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config);
    await writeKeysFile(keysPath(), (await store.get()) ?? "", {});
    expect((await keys.readCheck(SLUG)).results).toEqual({});
    expect((await keys.checkAll(config)).results.posthog).toBeUndefined();
  });

  it("keys saved with another computer key can't be read, and say how to fix it", async () => {
    const { keys } = await ready();
    await keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config);
    const elsewhere = setup(memoryStore());
    await elsewhere.keys.age.create();
    await expect(elsewhere.keys.stored(SLUG)).rejects.toThrow(/restore the recovery key/);
    expect((await elsewhere.keys.readCheck(SLUG)).results).toEqual({});
  });

  it("renaming the app takes its keys along", async () => {
    const { keys } = await ready();
    await keys.save("hetzner", { HCLOUD_TOKEN: "good-h" }, config);
    await keys.renameApp(SLUG, "pennywise");
    expect(await keys.stored("pennywise")).toEqual(["HCLOUD_TOKEN"]);
    expect((await keys.readCheck("pennywise")).results.hetzner?.ok).toBe(true);
  });

  it("two keys saved at once are both kept, with their results", async () => {
    const { keys } = await ready();
    await Promise.all([
      keys.checkAll(config),
      keys.save("posthog", { POSTHOG_PERSONAL_API_KEY: "good-phx" }, config),
      keys.save("hetzner", { HCLOUD_TOKEN: "good-h" }, config),
      keys.save("github", { GITHUB_TOKEN: "good-g" }, config),
      keys.save("digitalocean", { DIGITALOCEAN_TOKEN: "good-d" }, config),
      keys.checkAll(config),
    ]);
    expect((await keys.stored(SLUG)).length).toBe(4);
    const results = (await keys.readCheck(SLUG)).results;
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
