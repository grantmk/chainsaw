import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fakeFetch,
  fakeInfisical,
  fakeInfisicalState,
  fakeKeyServices,
  KEYS_CHECK,
  memoryStore,
  on,
} from "@chainsaw/cli/keys";
import type { AccountsStatus, KeyActionResponse, KeysStatus, StepStatus } from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

const state = fakeInfisicalState("good-secret");
const store = memoryStore();
const { fetch, calls } = fakeFetch(...fakeInfisical(state), ...fakeKeyServices());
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
  it("is to do until Infisical is connected", async () => {
    expect((await step("keys"))?.reasons).toEqual(["Connect Infisical, where the keys are kept."]);
    const status = await keys();
    expect(status.connection).toBeNull();
    expect(status.savedSignIn).toBeNull();
    expect(status.keys.map((k) => k.id)).toContain("cloudflare");
  });

  it("refuses to save a key before Infisical is connected", async () => {
    const r = await api("PUT", "/api/keys/posthog", {
      values: { POSTHOG_PERSONAL_API_KEY: "good-early" },
    });
    expect(r.status).toBe(422);
    expect((r.json as { error: string }).error).toMatch(/Connect Infisical first/);
  });

  it("explains a wrong client secret and keeps nothing", async () => {
    const r = await api("PUT", "/api/keys/infisical", {
      region: "us",
      clientId: "id",
      clientSecret: "wrong-secret-value",
    });
    expect(r.status).toBe(422);
    expect((r.json as { error: string }).error).toMatch(/didn't accept the client ID and secret/);
    expect(await store.get()).toBeNull();
  });

  it("connects: project made, identity kept, .infisical.yaml written; the Infisical account counts as proven", async () => {
    const r = await api("PUT", "/api/keys/infisical", {
      region: "us",
      clientId: "id",
      clientSecret: "good-secret",
    });
    expect(r.status).toBe(200);
    const status = (r.json as Extract<KeyActionResponse, { ok: true }>).keys;
    expect(status.connection).toMatchObject({
      domain: "https://app.infisical.com",
      storedIn: "memory",
    });
    expect(await readFile(join(h.root, ".infisical.yaml"), "utf8")).toContain("project-id: proj-1");
    const { accounts } = (await api("GET", "/api/accounts")).json as AccountsStatus;
    expect(accounts.find((a) => a.id === "infisical")?.proven).toBe(true);
    expect((await step("keys"))?.reasons).toContain("Cloudflare: no working key yet.");
  });

  it("saves a working key: stored, passed, and its account proven", async () => {
    const r = await api("PUT", "/api/keys/cloudflare", {
      values: { CLOUDFLARE_ACCOUNT_ID: "acc-123", CLOUDFLARE_API_TOKEN: "good-cloudflare-SECRET" },
    });
    expect(r.status).toBe(200);
    const body = r.json as Extract<KeyActionResponse, { ok: true }>;
    expect(body.result?.ok).toBe(true);
    const cloudflare = body.keys.keys.find((k) => k.id === "cloudflare");
    expect(cloudflare?.fields.every((f) => f.stored)).toBe(true);
    expect(cloudflare?.result?.ok).toBe(true);
    expect(state.secrets.get("proj-2")?.get("CLOUDFLARE_API_TOKEN")).toBe("good-cloudflare-SECRET");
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
    state.secrets.get("proj-2")?.set("POSTHOG_PERSONAL_API_KEY", "good-now");
    const r = await api("POST", "/api/keys/check");
    const body = r.json as Extract<KeyActionResponse, { ok: true }>;
    expect(body.keys.keys.find((k) => k.id === "posthog")?.result?.ok).toBe(true);
  });

  it("shows Infisical being unreachable as a problem, not an error page", async () => {
    const offline = await startHarness({
      keys: { fetch: () => Promise.reject(new TypeError("fetch failed")), store },
    });
    try {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(
        join(offline.root, ".infisical.yaml"),
        "version: 1\nsecrets-management:\n  project-id: p\n",
      );
      const r = await offline.api("GET", "/api/keys");
      expect(r.status).toBe(200);
      expect((r.json as KeysStatus).problem).toMatch(/Couldn't reach Infisical/);
    } finally {
      await offline.stop();
    }
  });

  it("a second app on this computer connects with the saved sign-in and finds the shared keys working", async () => {
    const second = await startHarness({ keys: { fetch, store } });
    try {
      const before = (await second.api("GET", "/api/keys")).json as KeysStatus;
      expect(before.connection).toBeNull();
      expect(before.savedSignIn).toEqual({ domain: "https://app.infisical.com" });
      const r = await second.api("PUT", "/api/keys/infisical", { reuse: true });
      expect(r.status).toBe(200);
      seen.push(JSON.stringify(r.json));
      const status = (r.json as Extract<KeyActionResponse, { ok: true }>).keys;
      expect(status.connection).not.toBeNull();
      // Checked on connecting: the shared Cloudflare key works here too; GitHub is per app.
      expect(status.keys.find((k) => k.id === "cloudflare")?.result?.ok).toBe(true);
      expect(status.keys.find((k) => k.id === "github")?.result).toBeNull();
    } finally {
      await second.stop();
    }
  });

  it("a connect that worked still says so when checking the keys afterwards fails", async () => {
    const flaky = fakeFetch(
      on("GET app.infisical.com/api/v4/secrets", { status: 500, json: { message: "boom" } }),
      ...fakeInfisical(fakeInfisicalState("good-secret")),
    );
    const other = await startHarness({ keys: { fetch: flaky.fetch, store: memoryStore() } });
    try {
      const r = await other.api("PUT", "/api/keys/infisical", {
        region: "us",
        clientId: "id",
        clientSecret: "good-secret",
      });
      expect(r.status).toBe(200);
      const status = (r.json as Extract<KeyActionResponse, { ok: true }>).keys;
      expect(status.connection).not.toBeNull();
      expect(status.problem).toMatch(/Infisical/);
    } finally {
      await other.stop();
    }
  });

  it("Forget removes the identity from this computer only", async () => {
    expect((await api("DELETE", "/api/keys/infisical")).status).toBe(204);
    expect(await store.get()).toBeNull();
    expect((await keys()).connection).toBeNull();
    expect(state.secrets.get("proj-2")?.size).toBeGreaterThan(0);
  });

  it("never sends a key value back, nor writes one to the check file", async () => {
    const everything = seen.join("\n");
    for (const secret of [
      "good-cloudflare-SECRET",
      "revoked-posthog-SECRET",
      "good-secret",
      "wrong-secret-value",
    ]) {
      expect(everything).not.toContain(secret);
    }
    const file = await readFile(join(h.root, KEYS_CHECK), "utf8");
    expect(file).not.toContain("SECRET");
    // Only Infisical and the services saw the values.
    expect(calls.every((c) => /infisical\.com|cloudflare\.com|posthog\.com/.test(c.url.host))).toBe(
      true,
    );
  });
});
