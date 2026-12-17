import { describe, expect, it } from "vitest";
import type { AppConfig } from "@chainsaw/config/app";
import { fakeFetch } from "../keys/fake-fetch.ts";
import { apply, plan } from "./engine.ts";
import {
  fakeCloudflare,
  fakeDigitalOceanWorld,
  fakeHetznerWorld,
  fakeSsh,
  fakeWorld,
  type FakeWorld,
} from "./fake.ts";
import { DEPLOY_PRIVATE, DEPLOY_PUBLIC, provisionSteps, type ProvisionContext } from "./steps.ts";

const base: AppConfig = {
  name: "Tidy",
  description: "Keeps things tidy.",
  destinations: ["ios", "android", "web"],
  slug: "tidy",
  scheme: "tidy",
  bundleId: "com.tidy.app",
  androidPackage: "com.tidy.app",
  windowsIdentity: "Tidy.Tidy",
  domains: {
    site: "tidy.dev",
    app: "app.tidy.dev",
    api: "api.tidy.dev",
    admin: "admin.tidy.dev",
    downloads: "downloads.tidy.dev",
    media: "media.tidy.dev",
    updates: "updates.tidy.dev",
  },
  emailFrom: "Tidy <hello@tidy.dev>",
  posthogRegion: "eu",
  brand: { primary: "#4F46E5", background: "#FFFFFF" },
  hosting: { provider: "hetzner", location: "nbg1", production: "cx33" },
  servers: { staging: "server.tidy.dev", production: "server.tidy.dev" },
};

function setup(
  options: {
    config?: Partial<AppConfig>;
    world?: FakeWorld;
    ssh?: Parameters<typeof fakeSsh>[1];
    secrets?: Record<string, string>;
  } = {},
) {
  const world = options.world ?? fakeWorld();
  const { fetch, calls } = fakeFetch(
    ...fakeCloudflare(world),
    ...fakeHetznerWorld(world),
    ...fakeDigitalOceanWorld(world),
  );
  const saved: Record<string, string> = {
    CLOUDFLARE_ACCOUNT_ID: "acc1",
    CLOUDFLARE_API_TOKEN: "good-cf",
    HCLOUD_TOKEN: "good-h",
    DIGITALOCEAN_TOKEN: "good-do",
    ...options.secrets,
  };
  const ssh = fakeSsh(world, options.ssh);
  const ctx: ProvisionContext = {
    config: { ...base, ...options.config },
    fetch,
    secrets: {
      get: (name) => Promise.resolve(saved[name]),
      save: (values) => Promise.resolve(void Object.assign(saved, values)),
    },
    ssh,
    waits: { startMs: 1_000, setupMs: 1_000, pollMs: 1 },
  };
  return { ctx, world, saved, calls, ssh, steps: provisionSteps(ctx.config) };
}

const states = (entries: { id: string; state: string }[]) =>
  Object.fromEntries(entries.map((e) => [e.id, e.state]));
const activate = (world: FakeWorld) => {
  world.zones.forEach((z) => (z.status = "active"));
};

describe("provision steps", () => {
  it("plans everything from nothing, asking before it buys", async () => {
    const { ctx, steps, calls } = setup();
    const result = await plan(steps, ctx);
    expect(states(result)).toEqual({
      domain: "todo",
      "deploy-key": "todo",
      "provider-key": "blocked",
      firewall: "todo",
      "server-production": "blocked",
      dns: "blocked",
      "ready-production": "blocked",
    });
    expect(result.find((e) => e.id === "server-production")?.title).toBe(
      "Server (staging and production)",
    );
    expect(calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("sets up everything free, waits on the nameservers, and asks to buy the server", async () => {
    const { ctx, steps, world, saved } = setup();
    const first = await apply(steps, ctx);
    const server = first.plan.find((e) => e.id === "server-production");
    expect(server?.state).toBe("approval");
    expect(server?.gate?.ask).toBe(
      "Buy a Hetzner CX33 server in Nuremberg, DE for staging and production, at €7.10 a month?",
    );
    const domain = first.plan.find((e) => e.id === "domain");
    expect(domain?.state).toBe("waiting");
    expect(domain?.detail).toContain("ada.ns.cloudflare.com and bob.ns.cloudflare.com");
    expect(world.servers).toHaveLength(0);
    expect(world.firewalls.map((f) => f.name)).toEqual(["tidy"]);
    expect(world.sshKeys.map((k) => [k.name, k.public_key])).toEqual([
      ["tidy-deploy", saved[DEPLOY_PUBLIC]],
    ]);
    expect(saved[DEPLOY_PRIVATE]).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----/);
  });

  it("buys the approved server, names it in DNS and waits until it's set up", async () => {
    const { ctx, steps, world, saved, ssh } = setup();
    const first = await apply(steps, ctx);
    activate(world);
    const gate = first.plan.find((e) => e.id === "server-production")?.gate?.id ?? "";
    expect(gate).toBe("server-production:hetzner:cx33:nbg1:7.1");
    const second = await apply(steps, ctx, { approved: [gate] });
    expect(states(second.plan)).toEqual(Object.fromEntries(steps.map((s) => [s.id, "done"])));
    const [server] = world.servers;
    expect(server).toMatchObject({ name: "tidy-production", size: "cx33", location: "nbg1" });
    expect(server?.userData).toContain(saved[DEPLOY_PUBLIC]);
    expect(server?.userData).toContain("disable_root: true");
    expect(world.records.map((r) => [r.type, r.name, r.content, r.proxied])).toEqual([
      ["A", "server.tidy.dev", server?.ipv4, false],
      ["AAAA", "server.tidy.dev", `2a01:4f8:c0c:${(server?.id ?? 0).toString(16)}::1`, false],
    ]);
    expect(ssh.commands.at(-1)).toBe(
      `deploy@${server?.ipv4 ?? ""}: cloud-init status; docker --version`,
    );
    expect(Object.keys(saved)).toContain(`SERVER_HOST_KEY_${String(server?.id)}`);
    const third = await apply(steps, ctx);
    expect(third.changed).toEqual([]);
    expect(world.servers).toHaveLength(1);
  });

  it("asks before pointing a live name somewhere new, and only then changes it", async () => {
    const world = fakeWorld();
    const { ctx, steps } = setup({ world });
    const first = await apply(steps, ctx);
    activate(world);
    const gate = first.plan.find((e) => e.id === "server-production")?.gate?.id ?? "";
    world.records.push({
      id: "old",
      type: "A",
      name: "server.tidy.dev",
      content: "192.0.2.9",
      proxied: false,
    });
    const second = await apply(steps, ctx, { approved: [gate] });
    const dns = second.plan.find((e) => e.id === "dns");
    expect(dns?.state).toBe("approval");
    expect(dns?.gate?.ask).toBe(
      "server.tidy.dev points at 192.0.2.9. Point it at your new server instead?",
    );
    expect(world.records.find((r) => r.id === "old")?.content).toBe("192.0.2.9");
    const third = await apply(steps, ctx, { approved: [dns?.gate?.id ?? ""] });
    expect(third.plan.find((e) => e.id === "dns")?.state).toBe("done");
    expect(world.records.find((r) => r.id === "old")?.content).toBe(world.servers[0]?.ipv4);
  });

  it("makes two servers when staging has its own, each asked for", async () => {
    const { ctx, steps } = setup({
      config: {
        hosting: {
          provider: "digitalocean",
          location: "fra1",
          production: "s-4vcpu-8gb",
          staging: "s-2vcpu-4gb",
        },
        servers: { staging: "staging-server.tidy.dev", production: "server.tidy.dev" },
      },
    });
    const result = await apply(steps, ctx);
    const asks = result.plan
      .filter((e) => e.state === "approval")
      .map((e) => [e.title, e.gate?.ask]);
    expect(asks).toEqual([
      [
        "Production server",
        "Buy a DigitalOcean s-4vcpu-8gb server in Frankfurt 1 for production, at $48.00 a month?",
      ],
      [
        "Staging server",
        "Buy a DigitalOcean s-2vcpu-4gb server in Frankfurt 1 for staging, at $24.00 a month?",
      ],
    ]);
  });

  it("says what to save first when there's no domain, key or server choice", async () => {
    const noDomain = setup({ config: { domains: { ...base.domains, site: "example.com" } } });
    expect((await plan(noDomain.steps, noDomain.ctx))[0]?.detail).toBe(
      "Save the Details step with your own domain first.",
    );
    const noHosting = setup({ config: { hosting: undefined } });
    expect(
      (await plan(noHosting.steps, noHosting.ctx)).find((e) => e.id === "firewall")?.detail,
    ).toBe("Choose your server on the Servers step first.");
    const noKey = setup({ secrets: { CLOUDFLARE_API_TOKEN: "" } });
    expect((await plan(noKey.steps, noKey.ctx))[0]?.detail).toBe(
      "Save the Cloudflare key on the Keys step first.",
    );
  });

  it("stops at a server that turns the deploy key away", async () => {
    const world = fakeWorld();
    const { ctx, steps } = setup({ world, ssh: { refuse: true } });
    const first = await apply(steps, ctx);
    activate(world);
    const gate = first.plan.find((e) => e.id === "server-production")?.gate?.id ?? "";
    const second = await apply(steps, ctx, { approved: [gate] });
    const ready = second.plan.find((e) => e.id === "ready-production");
    expect(ready?.state).toBe("failed");
    expect(ready?.detail).toMatch(/didn't accept the deploy key/);
  });
});
