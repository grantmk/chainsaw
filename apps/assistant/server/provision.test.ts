import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeFetch, fakeKeyServices } from "@chainsaw/cli/keys";
import { fakeCloudflare, fakeHetznerWorld, fakeSsh, fakeWorld } from "@chainsaw/cli/provision/fake";
import type { ConfigResponse, ProvisionStatus, StepStatus } from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

const world = fakeWorld();
const { fetch } = fakeFetch(
  ...fakeCloudflare(world),
  ...fakeHetznerWorld(world),
  ...fakeKeyServices(),
);
const CF_TOKEN = "good-cf-secret-token";
const H_TOKEN = "good-hz-secret-token";
/** Every response body this file sees, to prove no key or secret comes back. */
const seen: string[] = [];

let h: Harness;
beforeAll(async () => {
  h = await startHarness({
    keys: { fetch },
    provision: { ssh: fakeSsh(world), waits: { startMs: 1_000, setupMs: 1_000, pollMs: 1 } },
  });
});
afterAll(async () => h?.stop());

async function api(method: string, path: string, body?: unknown) {
  const response = await h.api(method, path, body);
  seen.push(JSON.stringify(response.json ?? null));
  return response;
}
const status = async () => (await api("GET", "/api/provision")).json as ProvisionStatus;
const step = async () =>
  ((await api("GET", "/api/steps")).json as StepStatus[]).find((s) => s.id === "provision");
async function settle(): Promise<ProvisionStatus> {
  for (let i = 0; i < 200; i++) {
    const s = await status();
    if (!s.running) return s;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("still running");
}
const entry = (s: ProvisionStatus, id: string) => s.plan.find((e) => e.id === id);

async function ownDomainAndServer() {
  const current = (await api("GET", "/api/config")).json as ConfigResponse;
  if (!current.ok) throw new Error("config");
  const c = current.config;
  const domains = Object.fromEntries(
    Object.entries(c.domains).map(([k, v]) => [k, v.replace(/example\.com|acme\.app/, "tidy.dev")]),
  );
  const details = {
    name: c.name,
    description: c.description,
    destinations: c.destinations,
    slug: c.slug,
    scheme: c.scheme,
    bundleId: c.bundleId,
    androidPackage: c.androidPackage,
    windowsIdentity: c.windowsIdentity,
    domains,
    emailFrom: "Tidy <hello@tidy.dev>",
  };
  expect((await api("PUT", "/api/config/details", details)).status).toBe(200);
  expect((await api("POST", "/api/keys/lock")).status).toBe(200);
  expect((await api("PUT", "/api/keys/lock/recovery-saved")).status).toBe(200);
  await api("PUT", "/api/keys/hetzner", { values: { HCLOUD_TOKEN: H_TOKEN } });
  await api("PUT", "/api/keys/cloudflare", {
    values: { CLOUDFLARE_ACCOUNT_ID: "acc1", CLOUDFLARE_API_TOKEN: CF_TOKEN },
  });
  const saved = await api("PUT", "/api/servers", {
    provider: "hetzner",
    location: "nbg1",
    production: "cx33",
    staging: null,
  });
  expect(saved.status).toBe(200);
}

describe("Provision step", () => {
  it("is to do until checked, and says what's missing first", async () => {
    expect((await step())?.status).toBe("todo");
    expect((await step())?.reasons).toEqual([
      "Press Check to see what will be set up in your accounts.",
    ]);
    const checked = (await api("POST", "/api/provision/check")).json as ProvisionStatus;
    expect(entry(checked, "domain")?.detail).toBe(
      "Save the Details step with your own domain first.",
    );
    expect((await step())?.reasons[0]).toBe(
      "Your domain on Cloudflare: Save the Details step with your own domain first.",
    );
  });

  it("sets up what's free, then waits for the nameservers and the approval to buy", async () => {
    await ownDomainAndServer();
    expect((await api("POST", "/api/provision/start", {})).status).toBe(200);
    const s = await settle();
    expect(s.problem).toBeNull();
    expect(entry(s, "domain")).toMatchObject({ state: "waiting" });
    expect(entry(s, "domain")?.detail).toContain("ada.ns.cloudflare.com");
    expect(entry(s, "firewall")?.state).toBe("done");
    expect(entry(s, "provider-key")?.state).toBe("done");
    expect(entry(s, "server-production")).toMatchObject({
      state: "approval",
      gate: {
        ask: "Buy a Hetzner CX33 server in Nuremberg, DE for staging and production, at €7.10 a month?",
      },
    });
    expect(s.changed.length).toBe(4);
    expect(world.servers).toHaveLength(0);
  });

  it("buys the server only with the approval, then finishes once the domain is active", async () => {
    world.zones.forEach((z) => (z.status = "active"));
    const gate = entry(await status(), "server-production")?.gate?.id;
    expect(gate).toBeDefined();
    await api("POST", "/api/provision/start", { approved: [gate] });
    const s = await settle();
    expect(s.plan.every((e) => e.state === "done")).toBe(true);
    expect(world.servers.map((x) => x.name)).toEqual(["my-app-production"]);
    expect((await step())?.status).toBe("done");
  });

  it("never sends a key or secret to the page", () => {
    const all = seen.join("\n");
    expect(all).not.toContain(CF_TOKEN);
    expect(all).not.toContain(H_TOKEN);
    expect(all).not.toContain("PRIVATE KEY");
  });

  it("refuses a malformed start", async () => {
    expect((await api("POST", "/api/provision/start", { approved: "all" })).status).toBe(400);
  });
});
