import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cp, mkdir, readdir, writeFile } from "node:fs/promises";
import { fakeFetch, fakeKeyServices, memoryStore } from "@chainsaw/cli/keys";
import type {
  AccountsStatus,
  ConfigResponse,
  CreateLockResponse,
  MoveStoreResponse,
  KeyActionResponse,
  KeysStatus,
  StepStatus,
} from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

const store = memoryStore();
const { fetch, calls } = fakeFetch(...fakeKeyServices());
/** Every response body this file sees, to prove no key value ever comes back. */
const seen: string[] = [];

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ keys: { fetch, store } });
});
afterAll(async () => h?.stop());

async function api(method: string, path: string, body?: unknown) {
  const response = await h.api(method, path, body);
  seen.push(JSON.stringify(response.json ?? null));
  return response;
}
const keys = async () => (await api("GET", "/api/keys")).json as KeysStatus;
/** The harness's key store: test-helpers puts ~/.chainsaw in the temp root. */
const storeDir = (root: string) => join(root, ".chainsaw-home", "keys");
async function slugOf(harness: Harness) {
  const r = (await harness.api("GET", "/api/config")).json as Extract<ConfigResponse, { ok: true }>;
  return r.config.slug;
}
const step = async (id: string) =>
  ((await api("GET", "/api/steps")).json as StepStatus[]).find((s) => s.id === id);

describe("Accounts step", () => {
  it("lists the template's destinations' accounts, D-U-N-S first, none ticked", async () => {
    const { accounts } = (await api("GET", "/api/accounts")).json as AccountsStatus;
    expect(accounts[0]?.id).toBe("duns");
    expect(accounts.every((a) => !a.have && !a.proven)).toBe(true);
    const accountsStep = await step("accounts");
    expect(accountsStep?.status).toBe("todo");
    expect(accountsStep?.reasons[0]).toMatch(/^Sign up for D-U-N-S number/);
    // Only the first letter of the lead time is lowered; names inside it keep their capitals.
    expect(accountsStep?.reasons).toContain(
      "Sign up for Apple Developer Program (1–2 days once you have the D-U-N-S number).",
    );
    expect(accountsStep?.reasons).toContain(
      "Sign up for Server provider (Hetzner or DigitalOcean) (minutes to a day).",
    );
  });

  it("a tick is remembered, and unticking forgets it", async () => {
    let { accounts } = (await api("PUT", "/api/accounts/duns", { have: true }))
      .json as AccountsStatus;
    expect(accounts.find((a) => a.id === "duns")?.have).toBe(true);
    expect((await step("accounts"))?.reasons.some((r) => r.startsWith("Sign up for D-U-N-S"))).toBe(
      false,
    );
    ({ accounts } = (await api("PUT", "/api/accounts/duns", { have: false }))
      .json as AccountsStatus);
    expect(accounts.find((a) => a.id === "duns")?.have).toBe(false);
  });
});

describe("Keys step", () => {
  let recoveryKey = "";

  it("is to do until this computer has a key", async () => {
    expect((await step("keys"))?.reasons).toEqual([
      "Make this computer's key: it locks the app's keys.",
    ]);
    const status = await keys();
    expect(status.lock).toEqual({ recipient: null, recoveryConfirmed: false, storedIn: "memory" });
    expect(status.keys.map((k) => k.id)).toContain("cloudflare");
  });

  it("refuses to save a key before there's a key to lock it with", async () => {
    const r = await api("PUT", "/api/keys/posthog", {
      values: { POSTHOG_PERSONAL_API_KEY: "good-early" },
    });
    expect(r.status).toBe(422);
  });

  it("makes the key once, shows its recovery copy once, and keeps it in the keychain", async () => {
    const r = await h.api("POST", "/api/keys/lock");
    expect(r.status).toBe(200);
    const body = r.json as Extract<CreateLockResponse, { ok: true }>;
    recoveryKey = body.recoveryKey;
    expect(recoveryKey).toMatch(/^AGE-SECRET-KEY-1/);
    expect(await store.get()).toBe(recoveryKey);
    expect(body.keys.lock.recipient).toMatch(/^age1/);
    expect((await keys()).lock.recipient).toBe(body.keys.lock.recipient);
    expect(JSON.stringify(await keys())).not.toContain(recoveryKey);
    const again = await api("POST", "/api/keys/lock");
    expect(again.status).toBe(422);
  });

  it("shows the recovery key again only until it's saved", async () => {
    const r = await h.api("POST", "/api/keys/lock/reveal");
    expect((r.json as Extract<CreateLockResponse, { ok: true }>).recoveryKey).toBe(recoveryKey);
  });

  it("asks for the recovery key to be saved before any key is", async () => {
    expect((await step("keys"))?.reasons).toEqual(["Save your recovery key somewhere safe."]);
    const early = await api("PUT", "/api/keys/posthog", {
      values: { POSTHOG_PERSONAL_API_KEY: "good-early" },
    });
    expect(early.status).toBe(422);
    expect((early.json as { error: string }).error).toMatch(/Save your recovery key first/);
    const r = await api("PUT", "/api/keys/lock/recovery-saved");
    expect(r.status).toBe(200);
    expect((r.json as Extract<KeyActionResponse, { ok: true }>).keys.lock.recoveryConfirmed).toBe(
      true,
    );
    expect((await step("keys"))?.reasons).toContain("Cloudflare: no working key yet.");
    expect((await api("POST", "/api/keys/lock/reveal")).status).toBe(422);
  });

  it("saves a working key: encrypted in the app's file, passed, and its account proven", async () => {
    const r = await api("PUT", "/api/keys/cloudflare", {
      values: { CLOUDFLARE_ACCOUNT_ID: "acc-123", CLOUDFLARE_API_TOKEN: "good-cloudflare-SECRET" },
    });
    expect(r.status).toBe(200);
    const body = r.json as Extract<KeyActionResponse, { ok: true }>;
    expect(body.result?.ok).toBe(true);
    const cloudflare = body.keys.keys.find((k) => k.id === "cloudflare");
    expect(cloudflare?.fields.every((f) => f.stored)).toBe(true);
    expect(cloudflare?.result?.ok).toBe(true);
    expect(await readFile(join(storeDir(h.root), `${await slugOf(h)}.age`), "utf8")).not.toContain(
      "SECRET",
    );
    const { accounts } = (await api("GET", "/api/accounts")).json as AccountsStatus;
    expect(accounts.find((a) => a.id === "cloudflare")?.proven).toBe(true);
    expect((await step("keys"))?.reasons).not.toContain("Cloudflare: no working key yet.");
  });

  it("saves a rejected key: stored, with the service's reason, and the step still to do", async () => {
    const r = await api("PUT", "/api/keys/posthog", {
      values: { POSTHOG_PERSONAL_API_KEY: "revoked-posthog-SECRET" },
    });
    const body = r.json as Extract<KeyActionResponse, { ok: true }>;
    expect(body.result?.ok).toBe(false);
    expect(body.result?.detail).toMatch(/PostHog doesn't accept/);
    expect(body.keys.keys.find((k) => k.id === "posthog")?.fields[0]?.stored).toBe(true);
    expect((await step("keys"))?.reasons).toContain("PostHog: no working key yet.");
  });

  it("refuses a missing field or a key it doesn't know", async () => {
    const empty = await api("PUT", "/api/keys/hetzner", { values: { HCLOUD_TOKEN: "  " } });
    expect(empty.status).toBe(422);
    expect((empty.json as { error: string }).error).toBe("API token is required.");
    const unknown = await api("PUT", "/api/keys/nonexistent", { values: { X: "y" } });
    expect(unknown.status).toBe(422);
  });

  it("Check all keys re-checks what's saved", async () => {
    const r = await api("POST", "/api/keys/check");
    const body = r.json as Extract<KeyActionResponse, { ok: true }>;
    expect(body.keys.keys.find((k) => k.id === "cloudflare")?.result?.ok).toBe(true);
  });

  it("another computer restores the recovery key and opens the same file", async () => {
    const elsewhere = memoryStore();
    const other = await startHarness({ keys: { fetch, store: elsewhere } });
    try {
      const slug = await slugOf(h);
      await mkdir(storeDir(other.root), { recursive: true });
      await cp(join(storeDir(h.root), `${slug}.age`), join(storeDir(other.root), `${slug}.age`));
      // A fresh computer's own key can't open it, and says how to fix that.
      expect((await other.api("POST", "/api/keys/lock")).status).toBe(200);
      expect(((await other.api("GET", "/api/keys")).json as KeysStatus).problem).toMatch(
        /restore the recovery key/,
      );
      const bad = await other.api("PUT", "/api/keys/lock", { recoveryKey: "age1public" });
      expect(bad.status).toBe(422);
      const r = await other.api("PUT", "/api/keys/lock", { recoveryKey: ` ${recoveryKey} ` });
      expect(r.status).toBe(200);
      const status = (r.json as Extract<KeyActionResponse, { ok: true }>).keys;
      expect(status.problem).toBeNull();
      expect(status.lock.recoveryConfirmed).toBe(true);
      expect(status.keys.find((k) => k.id === "cloudflare")?.fields[0]?.stored).toBe(true);
    } finally {
      await other.stop();
    }
  });

  it("keeps the store in ~/.chainsaw/keys, unsynced, until moved to a synced folder and back", async () => {
    let status = await keys();
    expect(status.store.dir).toBe(storeDir(h.root));
    expect(status.store.synced).toBe(false);
    expect(status.store.conflicts).toEqual([]);
    const synced = join(h.root, "Dropbox");
    await mkdir(synced);
    const missing = await api("PUT", "/api/keys/store", { target: join(h.root, "nope") });
    expect(missing.status).toBe(422);
    const r = await api("PUT", "/api/keys/store", { target: synced });
    expect(r.status).toBe(200);
    status = (r.json as Extract<MoveStoreResponse, { ok: true }>).keys;
    expect(status.store).toMatchObject({ dir: join(synced, "chainsaw"), synced: true });
    expect(status.keys.find((k) => k.id === "cloudflare")?.result?.ok).toBe(true);
    expect((await readdir(storeDir(h.root))).filter((f) => f.endsWith(".age"))).toEqual([]);
    const back = await api("PUT", "/api/keys/store", { target: null });
    expect((back.json as Extract<MoveStoreResponse, { ok: true }>).keys.store.synced).toBe(false);
  });

  it("shows a sync service's conflicted copy and keeps the one chosen", async () => {
    const slug = await slugOf(h);
    const conflicted = `${slug} (Laptop's conflicted copy).age`;
    await cp(join(storeDir(h.root), `${slug}.age`), join(storeDir(h.root), conflicted));
    expect((await keys()).store.conflicts).toEqual([conflicted]);
    const r = await api("PUT", "/api/keys/conflict", { name: conflicted, keep: "this" });
    expect(r.status).toBe(200);
    expect((r.json as Extract<KeyActionResponse, { ok: true }>).keys.store.conflicts).toEqual([]);
    const wrong = await api("PUT", "/api/keys/conflict", { name: "other.age", keep: "other" });
    expect(wrong.status).toBe(422);
  });

  it("the Details step renames the app's keys with its slug, and refuses another app's slug", async () => {
    const config = ((await api("GET", "/api/config")).json as Extract<ConfigResponse, { ok: true }>)
      .config;
    const details = Object.fromEntries(
      [
        "name",
        "description",
        "destinations",
        "slug",
        "scheme",
        "bundleId",
        "androidPackage",
        "windowsIdentity",
        "domains",
        "emailFrom",
      ].map((k) => [k, (config as unknown as Record<string, unknown>)[k]]),
    );
    const renamed = await api("PUT", "/api/config/details", { ...details, slug: "pennywise" });
    expect(renamed.status).toBe(200);
    expect(await readdir(storeDir(h.root))).toContain("pennywise.age");
    expect((await keys()).keys.find((k) => k.id === "cloudflare")?.result?.ok).toBe(true);

    // Another app on this computer already owns "notes".
    const apps = join(storeDir(h.root), "apps.json");
    const owners = JSON.parse(await readFile(apps, "utf8")) as Record<string, unknown>;
    await writeFile(apps, JSON.stringify({ ...owners, notes: { repo: "octo/notes", root: "/x" } }));
    const refused = await api("PUT", "/api/config/details", { ...details, slug: "notes" });
    expect(refused.status).toBe(422);
    expect(JSON.stringify(refused.json)).toContain("Another app on this computer (octo/notes)");
    await api("PUT", "/api/config/details", details);
  });

  it("never sends a key value back, nor writes one to the check file", async () => {
    const everything = seen.join("\n");
    for (const secret of ["good-cloudflare-SECRET", "revoked-posthog-SECRET", recoveryKey]) {
      expect(everything).not.toContain(secret);
    }
    const file = await readFile(join(storeDir(h.root), `${await slugOf(h)}.check.json`), "utf8");
    expect(file).not.toContain("SECRET");
    // Only the services saw the values.
    expect(calls.every((c) => /cloudflare\.com|posthog\.com/.test(c.url.host))).toBe(true);
  });
});
