import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  fakeFetch,
  fakeInfisical,
  fakeInfisicalState,
  fakeKeyServices,
  memoryStore,
} from "@chainsaw/cli/keys";
import { fakeDigitalOcean, fakeHetzner } from "@chainsaw/cli/servers";
import type {
  ConfigResponse,
  ServersActionResponse,
  ServersStatus,
  StepStatus,
} from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

const TOKEN = "good-hz-secret-token";
const { fetch, calls } = fakeFetch(
  ...fakeInfisical(fakeInfisicalState("good-secret")),
  // Before the key checks' simpler stand-ins, which answer the same Hetzner path.
  ...fakeHetzner(),
  ...fakeDigitalOcean(),
  ...fakeKeyServices(),
);
/** Every response body this file sees, to prove the provider key never comes back. */
const seen: string[] = [];

let h: Harness;
beforeAll(async () => {
  h = await startHarness({ keys: { fetch, store: memoryStore() } });
});
afterAll(async () => h?.stop());

async function api(method: string, path: string, body?: unknown) {
  const response = await h.api(method, path, body);
  seen.push(JSON.stringify(response.json ?? null));
  return response;
}
const servers = async (query = "") =>
  (await api("GET", `/api/servers${query}`)).json as ServersStatus;
const save = async (body: unknown) => {
  const response = await api("PUT", "/api/servers", body);
  return { status: response.status, json: response.json as ServersActionResponse };
};
const step = async () =>
  ((await api("GET", "/api/steps")).json as StepStatus[]).find((s) => s.id === "servers");
const configFile = () => readFile(join(h.root, "chainsaw.config.ts"), "utf8");
const arch = process.arch === "arm64" ? "arm" : "x86";

async function useDomain(domain: string) {
  const current = (await api("GET", "/api/config")).json as ConfigResponse;
  if (!current.ok) throw new Error("config");
  const c = current.config;
  const domains = Object.fromEntries(
    Object.entries(c.domains).map(([k, v]) => [k, v.replace(/example\.com|acme\.app/, domain)]),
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
    emailFrom: `My App <hello@${domain}>`,
  };
  expect((await api("PUT", "/api/config/details", details)).status).toBe(200);
}

describe("Servers step", () => {
  it("is to do, and asks for a server key before it can show anything", async () => {
    const status = await servers();
    expect(status.providers.map((p) => [p.provider, p.ready])).toEqual([
      ["hetzner", false],
      ["digitalocean", false],
    ]);
    expect(status.providers[0]?.url).toBe("https://www.hetzner.com/cloud");
    expect(status.catalog).toBeNull();
    expect(status.problem).toBe(
      "Save a Hetzner or DigitalOcean key on the Keys step first: the prices come from your account.",
    );
    expect(status.needsDomain).toBe(true);
    expect((await step())?.reasons).toEqual(["Choose where your server runs and how big it is."]);
  });

  it("with a working Hetzner key, shows its catalogue and a suggestion near the app's users", async () => {
    expect(
      (
        await api("PUT", "/api/keys/infisical", {
          region: "us",
          clientId: "id",
          clientSecret: "good-secret",
        })
      ).status,
    ).toBe(200);
    expect(
      (await api("PUT", "/api/keys/hetzner", { values: { HCLOUD_TOKEN: TOKEN } })).status,
    ).toBe(200);
    const status = await servers();
    expect(status.provider).toBe("hetzner");
    expect(status.providers.find((p) => p.provider === "hetzner")?.ready).toBe(true);
    expect(status.problem).toBeNull();
    expect(status.catalog?.currency).toBe("EUR");
    expect(status.catalog?.offers.map((o) => o.id)).toContain("cx33");
    // The template's PostHog region is eu: a European location.
    expect(status.suggested).toEqual({
      zone: "europe",
      architecture: arch,
      shared: { location: "fsn1", offer: arch === "arm" ? "cax21" : "cx33" },
      staging: { location: "fsn1", offer: arch === "arm" ? "cax21" : "cx33" },
    });
    expect(status.floors.shared).toEqual({ vcpus: 4, memoryGb: 8 });
  });

  it("a provider without a working key can't be shown or chosen", async () => {
    const status = await servers("?provider=digitalocean");
    expect(status.provider).toBe("hetzner");
    const { status: code, json } = await save({
      provider: "digitalocean",
      location: "fra1",
      production: "s-4vcpu-8gb",
      staging: null,
    });
    expect(code).toBe(422);
    expect(json).toEqual({
      ok: false,
      error: "Save a DigitalOcean key on the Keys step first.",
    });
  });

  it("won't save while the app still has the template's example.com domain", async () => {
    const { status, json } = await save({
      provider: "hetzner",
      location: "fsn1",
      production: "cx33",
      staging: null,
    });
    expect(status).toBe(422);
    expect(json).toEqual({
      ok: false,
      error: "Save the Details step with your own domain first: the server is named after it.",
    });
  });

  it("refuses a size that isn't for sale in that place", async () => {
    await useDomain("acme.app");
    const { status, json } = await save({
      provider: "hetzner",
      location: "nbg1",
      production: "cax21",
      staging: null,
    });
    expect(status).toBe(422);
    expect(json).toEqual({
      ok: false,
      error: "Hetzner doesn't sell cax21 in Nuremberg, DE right now: pick another size or place.",
    });
  });

  it("saves one shared server to chainsaw.config.ts and the step is done", async () => {
    const { status, json } = await save({
      provider: "hetzner",
      location: "fsn1",
      production: "cx33",
      staging: null,
    });
    expect(status).toBe(200);
    expect(json.ok && json.servers.saved).toEqual({
      provider: "hetzner",
      location: "fsn1",
      production: "cx33",
    });
    const config = (await api("GET", "/api/config")).json as ConfigResponse;
    expect(config.ok && config.config.hosting).toEqual({
      provider: "hetzner",
      location: "fsn1",
      production: "cx33",
    });
    expect(config.ok && config.config.servers).toEqual({
      staging: "server.acme.app",
      production: "server.acme.app",
    });
    expect(await configFile()).toMatch(/hosting: \{\s+provider: "hetzner",/);
    expect((await step())?.status).toBe("done");
  });

  it("saves a separate staging server with its own hostname", async () => {
    const { json } = await save({
      provider: "hetzner",
      location: "fsn1",
      production: "cx33",
      staging: "cax21",
    });
    expect(json.ok && json.servers.saved?.staging).toBe("cax21");
    expect(await configFile()).toContain('staging: "staging-server.acme.app"');
    expect((await step())?.status).toBe("done");
  });

  it("is to do again when the domain changes under it", async () => {
    expect((await servers()).current).toBe(true);
    await useDomain("budgetly.io");
    expect((await step())?.reasons).toEqual([
      "The server names don't match your domain any more: press Save on this step again.",
    ]);
    // The page mustn't call the old choice saved while the step says to save again.
    expect((await servers()).current).toBe(false);
    await save({ provider: "hetzner", location: "fsn1", production: "cx33", staging: null });
    expect((await step())?.status).toBe("done");
    expect((await servers()).current).toBe(true);
  });

  it("reads the price list again when the key is replaced", async () => {
    const reads = () => calls.filter((c) => c.url.pathname === "/v1/server_types").length;
    await servers();
    const before = reads();
    await servers();
    expect(reads()).toBe(before);
    await api("PUT", "/api/keys/hetzner", { values: { HCLOUD_TOKEN: `${TOKEN}-2` } });
    await servers();
    expect(reads()).toBeGreaterThan(before);
  });

  it("never sends the provider key to the page", () => {
    expect(seen.join("\n")).not.toContain("good-hz-secret");
  });
});
