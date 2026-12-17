// The Provision step's steps, in order (docs/adr/0047, docs/PROVISIONING.md): the domain on
// Cloudflare, the deploy key, the provider's key and firewall, the servers (approved: they cost
// money), their DNS names, and each server finished setting up.
import { placeholders, type AppConfig } from "@chainsaw/config/app";
import type { FetchLike } from "../keys/fake-fetch.ts";
import { fetchCatalog, PROVIDER_KEYS, PROVIDER_NAMES, ServersError } from "../servers/catalog.ts";
import { cloudInit, DEPLOY_USER } from "./cloud-init.ts";
import { cloudflare, type Cloudflare } from "./cloudflare.ts";
import { ProvisionError, type ProvisionStep, type StepCheck } from "./engine.ts";
import { hostingFor, type Hosting, type ServerInfo } from "./hosting.ts";
import { makeDeployKey, SshError, type SshRun } from "./ssh.ts";

export const DEPLOY_PRIVATE = "DEPLOY_SSH_PRIVATE_KEY";
export const DEPLOY_PUBLIC = "DEPLOY_SSH_PUBLIC_KEY";

export interface ProvisionContext {
  config: AppConfig;
  fetch: FetchLike;
  /** Values in the app's keys file: bootstrap keys and generated secrets. Never logged. */
  secrets: {
    get(name: string): Promise<string | undefined>;
    save(values: Record<string, string>): Promise<void>;
  };
  ssh: SshRun;
  /** How long to wait for a new server to start and set itself up; tests shorten them. */
  waits?: { startMs?: number; setupMs?: number; pollMs?: number };
}

type Step = ProvisionStep<ProvisionContext>;
export type Role = "production" | "staging";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function need(ctx: ProvisionContext, name: string, keyName: string): Promise<string> {
  const value = await ctx.secrets.get(name);
  if (!value) throw new ProvisionError(`Save the ${keyName} key on the Keys step first.`);
  return value;
}

function domainOf(ctx: ProvisionContext): string {
  if (placeholders(ctx.config).some((p) => p.field === "domains")) {
    throw new ProvisionError("Save the Details step with your own domain first.");
  }
  return ctx.config.domains.site;
}

async function cf(ctx: ProvisionContext): Promise<Cloudflare> {
  return cloudflare(
    await need(ctx, "CLOUDFLARE_ACCOUNT_ID", "Cloudflare"),
    await need(ctx, "CLOUDFLARE_API_TOKEN", "Cloudflare"),
    ctx.fetch,
  );
}

function hostingOf(ctx: ProvisionContext) {
  const { hosting } = ctx.config;
  if (!hosting) throw new ProvisionError("Choose your server on the Servers step first.");
  return hosting;
}

async function provider(ctx: ProvisionContext): Promise<Hosting> {
  const { provider } = hostingOf(ctx);
  const token = await need(ctx, PROVIDER_KEYS[provider].field, PROVIDER_NAMES[provider]);
  return hostingFor(provider, token, ctx.fetch);
}

/** The servers this app has: one shared, or production and staging. */
export function roles(config: AppConfig): Role[] {
  return config.hosting?.staging === undefined ? ["production"] : ["production", "staging"];
}

export const serverName = (config: AppConfig, role: Role) => `${config.slug}-${role}`;
const keyName = (config: AppConfig) => `${config.slug}-deploy`;
/** Two public keys are the same key whatever their comment. */
const sameKey = (a: string, b: string) =>
  a.trim().split(/\s+/).slice(0, 2).join(" ") === b.trim().split(/\s+/).slice(0, 2).join(" ");

function serverTitle(config: AppConfig, role: Role, what: string): string {
  if (roles(config).length === 1) return `${what} (staging and production)`;
  return `${role === "production" ? "Production" : "Staging"} ${what.toLowerCase()}`;
}

const domainStep: Step = {
  id: "domain",
  title: "Your domain on Cloudflare",
  kind: "assisted",
  after: [],
  async check(ctx) {
    const domain = domainOf(ctx);
    const zone = await (await cf(ctx)).findZone(domain);
    if (!zone)
      return { state: "todo", detail: `Adds ${domain} to your Cloudflare account (free).` };
    if (zone.status === "active") return { state: "done", detail: `${domain} is on Cloudflare.` };
    const [first, second] = zone.name_servers;
    return {
      state: "waiting",
      detail: `Where you bought ${domain}, change its nameservers to ${first ?? "?"} and ${second ?? "?"}. Cloudflare notices within a few hours; press Check again then.`,
      link: `https://dash.cloudflare.com/${await need(ctx, "CLOUDFLARE_ACCOUNT_ID", "Cloudflare")}/${domain}`,
    };
  },
  async apply(ctx) {
    const domain = domainOf(ctx);
    await (await cf(ctx)).addZone(domain);
    return `added ${domain} to Cloudflare`;
  },
};

const deployKeyStep: Step = {
  id: "deploy-key",
  title: "Deploy key",
  kind: "agent",
  after: [],
  async check(ctx) {
    const saved =
      (await ctx.secrets.get(DEPLOY_PRIVATE)) !== undefined &&
      (await ctx.secrets.get(DEPLOY_PUBLIC)) !== undefined;
    return saved
      ? { state: "done", detail: "Saved in the app's keys file." }
      : {
          state: "todo",
          detail: "Makes an SSH key for deploys and saves it in the app's keys file.",
        };
  },
  async apply(ctx) {
    const key = makeDeployKey(keyName(ctx.config));
    await ctx.secrets.save({ [DEPLOY_PRIVATE]: key.privateKey, [DEPLOY_PUBLIC]: key.publicKey });
    return "made the deploy key and saved it in the app's keys file";
  },
};

const providerKeyStep: Step = {
  id: "provider-key",
  title: "Deploy key on your server provider",
  kind: "agent",
  after: ["deploy-key"],
  async check(ctx) {
    const host = await provider(ctx);
    const name = keyName(ctx.config);
    const found = await host.findSshKey(name);
    if (!found) return { state: "todo", detail: `Adds the deploy key to ${host.name} as ${name}.` };
    if (!sameKey(found.publicKey, await need(ctx, DEPLOY_PUBLIC, "deploy"))) {
      throw new ProvisionError(
        `${host.name} already has a different key called ${name}: delete it on ${host.name}'s SSH keys page, then press Check.`,
      );
    }
    return { state: "done", detail: `${host.name} has it as ${name}.` };
  },
  async apply(ctx) {
    const host = await provider(ctx);
    const name = keyName(ctx.config);
    await host.addSshKey(name, await need(ctx, DEPLOY_PUBLIC, "deploy"), ctx.config.slug);
    return `added the deploy key to ${host.name} as ${name}`;
  },
};

const firewallStep: Step = {
  id: "firewall",
  title: "Firewall",
  kind: "agent",
  after: [],
  async check(ctx) {
    const host = await provider(ctx);
    return (await host.findFirewall(ctx.config.slug))
      ? {
          state: "done",
          detail: `${host.name}'s firewall ${ctx.config.slug} lets in SSH and web only.`,
        }
      : {
          state: "todo",
          detail: `Makes a ${host.name} firewall that lets in SSH, HTTP and HTTPS only (free).`,
        };
  },
  async apply(ctx) {
    const host = await provider(ctx);
    await host.addFirewall(ctx.config.slug, ctx.config.slug);
    return `made the ${host.name} firewall ${ctx.config.slug}`;
  },
};

function money(amount: number, currency: string): string {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amount);
}

function serverStep(role: Role): Step {
  const size = (config: AppConfig) =>
    (role === "production" ? config.hosting?.production : config.hosting?.staging) ?? "";
  return {
    id: `server-${role}`,
    title: "",
    kind: "agent",
    after: ["provider-key", "firewall"],
    async check(ctx): Promise<StepCheck> {
      const host = await provider(ctx);
      const name = serverName(ctx.config, role);
      const found = await host.findServer(name);
      if (found?.running) {
        return {
          state: "done",
          detail: `${name} is running at ${found.ipv4 ?? found.ipv6 ?? "?"}.`,
        };
      }
      if (found) {
        return {
          state: "waiting",
          detail: `${host.name} is still starting ${name}: press Check in a minute.`,
        };
      }
      const hosting = hostingOf(ctx);
      const wanted = size(ctx.config);
      const catalog = await fetchCatalog(
        hosting.provider,
        await need(ctx, PROVIDER_KEYS[hosting.provider].field, host.name),
        ctx.fetch,
      ).catch((error: unknown) => {
        if (error instanceof ServersError) throw new ProvisionError(error.message);
        throw error;
      });
      const offer = catalog.offers.find((o) => o.id === wanted);
      const price = offer?.prices[hosting.location];
      const place = catalog.locations.find((l) => l.id === hosting.location);
      if (!offer || price === undefined || !place) {
        throw new ProvisionError(
          `${host.name} doesn't sell ${wanted} in ${hosting.location} any more: choose again on the Servers step.`,
        );
      }
      const cost = money(price, catalog.currency);
      const forWhat = roles(ctx.config).length === 1 ? "staging and production" : role;
      return {
        state: "todo",
        detail: `Buys ${name}: ${host.name} ${offer.label} (${String(offer.vcpus)} vCPU, ${String(offer.memoryGb)} GB) in ${place.name}, ${cost} a month.`,
        gate: {
          id: `server-${role}:${hosting.provider}:${wanted}:${hosting.location}:${String(price)}`,
          ask: `Buy a ${host.name} ${offer.label} server in ${place.name} for ${forWhat}, at ${cost} a month?`,
        },
      };
    },
    async apply(ctx) {
      const host = await provider(ctx);
      const hosting = hostingOf(ctx);
      const name = serverName(ctx.config, role);
      const key = await host.findSshKey(keyName(ctx.config));
      const firewall = await host.findFirewall(ctx.config.slug);
      if (!key || !firewall)
        throw new ProvisionError("The deploy key or firewall went missing: press Check.");
      let server: ServerInfo | null = await host.createServer({
        name,
        size: size(ctx.config),
        location: hosting.location,
        userData: cloudInit(await need(ctx, DEPLOY_PUBLIC, "deploy")),
        sshKeyId: key.id,
        firewallId: firewall.id,
        slug: ctx.config.slug,
      });
      const until = Date.now() + (ctx.waits?.startMs ?? 180_000);
      while (!server?.running && Date.now() < until) {
        await sleep(ctx.waits?.pollMs ?? 5_000);
        server = await host.findServer(name);
      }
      return `bought ${name} (${size(ctx.config)} in ${hosting.location}) at ${server?.ipv4 ?? "an address still coming"}`;
    },
  };
}

interface DnsChange {
  host: string;
  type: "A" | "AAAA";
  to: string;
  from?: { id: string; content: string };
}

async function dnsChanges(
  ctx: ProvisionContext,
  cfApi: Cloudflare,
  zoneId: string,
): Promise<DnsChange[]> {
  const host = await provider(ctx);
  const changes: DnsChange[] = [];
  for (const role of roles(ctx.config)) {
    const server = await host.findServer(serverName(ctx.config, role));
    const name = ctx.config.servers[role];
    const wanted: [DnsChange["type"], string | null | undefined][] = [
      ["A", server?.ipv4],
      ["AAAA", server?.ipv6],
    ];
    const records = await cfApi.records(zoneId, name);
    for (const [type, to] of wanted) {
      if (!to) continue;
      const same = records.filter((r) => r.type === type);
      if (same.some((r) => r.content === to)) continue;
      const old = same[0];
      changes.push({
        host: name,
        type,
        to,
        ...(old ? { from: { id: old.id, content: old.content } } : {}),
      });
    }
  }
  return changes;
}

async function zoneId(ctx: ProvisionContext, api: Cloudflare): Promise<string> {
  const zone = await api.findZone(domainOf(ctx));
  if (!zone) throw new ProvisionError("The domain isn't on Cloudflare any more: press Check.");
  return zone.id;
}

function dnsStep(after: string[]): Step {
  return {
    id: "dns",
    title: "Server names in DNS",
    kind: "agent",
    after: ["domain", ...after],
    async check(ctx) {
      const api = await cf(ctx);
      const changes = await dnsChanges(ctx, api, await zoneId(ctx, api));
      const names = [...new Set(roles(ctx.config).map((r) => ctx.config.servers[r]))].join(" and ");
      if (changes.length === 0) return { state: "done", detail: `${names} point at your servers.` };
      const moves = changes.filter((c) => c.from);
      return {
        state: "todo",
        detail: changes
          .map((c) =>
            c.from
              ? `Points ${c.host} (${c.type}) at ${c.to} instead of ${c.from.content}.`
              : `Adds ${c.host} (${c.type}) → ${c.to}.`,
          )
          .join(" "),
        ...(moves.length
          ? {
              gate: {
                id: `dns:${moves.map((c) => `${c.host}:${c.type}:${c.from?.content ?? ""}>${c.to}`).join(",")}`,
                ask: `${moves.map((c) => `${c.host} points at ${c.from?.content ?? ""}`).join("; ")}. Point it at your new server instead?`,
              },
            }
          : {}),
      };
    },
    async apply(ctx) {
      const api = await cf(ctx);
      const zone = await zoneId(ctx, api);
      const changes = await dnsChanges(ctx, api, zone);
      for (const c of changes) {
        const record = { type: c.type, name: c.host, content: c.to };
        if (c.from) await api.updateRecord(zone, c.from.id, record);
        else await api.addRecord(zone, record);
      }
      return changes.map((c) => `${c.host} ${c.type} → ${c.to}`).join(", ");
    },
  };
}

const hostKeyName = (serverId: string) => `SERVER_HOST_KEY_${serverId}`;

function readyStep(role: Role): Step {
  async function target(ctx: ProvisionContext) {
    const host = await provider(ctx);
    const server = await host.findServer(serverName(ctx.config, role));
    if (!server?.ipv4) throw new ProvisionError("The server went missing: press Check.");
    const hostKey = await ctx.secrets.get(hostKeyName(server.id));
    return {
      server,
      ssh: {
        host: server.ipv4,
        user: DEPLOY_USER,
        privateKey: await need(ctx, DEPLOY_PRIVATE, "deploy"),
        ...(hostKey ? { hostKey } : {}),
      },
    };
  }
  async function run(ctx: ProvisionContext, command: string, timeoutMs: number) {
    const { server, ssh } = await target(ctx);
    try {
      const result = await ctx.ssh(ssh, command, timeoutMs);
      if (!ssh.hostKey && result.hostKey) {
        await ctx.secrets.save({ [hostKeyName(server.id)]: result.hostKey });
      }
      return result;
    } catch (error) {
      if (!(error instanceof SshError)) throw error;
      if (error.kind === "unreachable") return null;
      throw new ProvisionError(
        error.kind === "denied"
          ? `${ssh.host} didn't accept the deploy key: if the server was made by hand, delete it and press Set up again.`
          : `${ssh.host} isn't the server seen there before, so nothing was sent to it: ask your agent to check the server before going on.`,
      );
    }
  }
  return {
    id: `ready-${role}`,
    title: "",
    kind: "agent",
    after: [`server-${role}`, "deploy-key"],
    async check(ctx) {
      const result = await run(ctx, "cloud-init status; docker --version", 20_000);
      const status = /status:\s*(\w+)/.exec(result?.stdout ?? "")?.[1];
      if (status === "error") {
        throw new ProvisionError(
          "The server's first-boot setup failed: delete the server on your provider's page, then press Set up to make a new one.",
        );
      }
      const docker = /Docker version ([\d.]+)/.exec(result?.stdout ?? "")?.[1];
      if (status === "done" && docker) {
        return {
          state: "done",
          detail: `Docker ${docker}; logins only as ${DEPLOY_USER} with the deploy key.`,
        };
      }
      return { state: "todo", detail: "Waits while the server sets itself up (a few minutes)." };
    },
    async apply(ctx) {
      const until = Date.now() + (ctx.waits?.setupMs ?? 600_000);
      while (Date.now() < until) {
        const result = await run(
          ctx,
          "cloud-init status --wait; docker --version",
          until - Date.now(),
        );
        if (result) return "the server finished setting itself up";
        await sleep(ctx.waits?.pollMs ?? 5_000);
      }
      return "waited for the server to set itself up";
    },
  };
}

/** Every step for this app's choices, in order. */
export function provisionSteps(config: AppConfig): Step[] {
  const servers = roles(config).map((role) => ({
    ...serverStep(role),
    title: serverTitle(config, role, "Server"),
  }));
  const ready = roles(config).map((role) => ({
    ...readyStep(role),
    title: serverTitle(config, role, "Server set up"),
  }));
  return [
    domainStep,
    deployKeyStep,
    providerKeyStep,
    firewallStep,
    ...servers,
    dnsStep(servers.map((s) => s.id)),
    ...ready,
  ];
}
