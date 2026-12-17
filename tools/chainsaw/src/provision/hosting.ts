// What provisioning asks of a server provider (docs/adr/0047): the deploy key, the firewall and the
// servers, each found by its name, so the provider's account is the state. Hetzner
// (docs.hetzner.cloud) and DigitalOcean (docs.digitalocean.com/reference/api), checked 2026-12-17.
import { z } from "zod";
import { PROVIDER_NAMES, type Provider } from "../servers/catalog.ts";
import type { FetchLike } from "../keys/fake-fetch.ts";
import { ProvisionError } from "./engine.ts";

export interface ServerInfo {
  id: string;
  name: string;
  running: boolean;
  ipv4: string | null;
  ipv6: string | null;
}

export interface NewServer {
  name: string;
  size: string;
  location: string;
  userData: string;
  sshKeyId: string;
  firewallId: string;
  /** Label/tag every resource carries, so the owner can tell which app it's for. */
  slug: string;
}

export interface Hosting {
  name: string;
  findSshKey(name: string): Promise<{ id: string; publicKey: string } | null>;
  addSshKey(name: string, publicKey: string, slug: string): Promise<{ id: string }>;
  findFirewall(name: string): Promise<{ id: string } | null>;
  addFirewall(name: string, slug: string): Promise<{ id: string }>;
  findServer(name: string): Promise<ServerInfo | null>;
  createServer(server: NewServer): Promise<ServerInfo>;
}

/** SSH, HTTP and HTTPS from anywhere; everything else stays closed. */
const OPEN_PORTS = ["22", "80", "443"];
const ANYWHERE = ["0.0.0.0/0", "::/0"];

function client(provider: Provider, base: string, token: string, fetch: FetchLike) {
  const name = PROVIDER_NAMES[provider];
  return async function call<T>(
    schema: z.ZodType<T>,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ProvisionError(
        `Couldn't reach ${name}: check this computer's internet connection, then try again.`,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProvisionError(
        `${name} didn't let the saved key do this: save a key with read and write access on the Keys step.`,
      );
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      // Both providers put a readable message in the error body; it never holds the token.
      const said = z
        .union([
          z.object({ error: z.object({ message: z.string() }) }),
          z.object({ message: z.string() }),
        ])
        .safeParse(data);
      const message = said.success
        ? "error" in said.data
          ? said.data.error.message
          : said.data.message
        : undefined;
      throw new ProvisionError(
        message
          ? `${name} said: ${message.replace(/\.$/, "")}.`
          : `${name} answered ${String(response.status)}: try again in a minute.`,
      );
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new ProvisionError(`${name} sent something unexpected: try again in a minute.`);
    }
    return parsed.data;
  };
}

// Hetzner
const hSshKey = z.object({ id: z.number(), name: z.string(), public_key: z.string() });
const hFirewall = z.object({ id: z.number(), name: z.string() });
const hServer = z.object({
  id: z.number(),
  name: z.string(),
  status: z.string(),
  public_net: z.object({
    ipv4: z.object({ ip: z.string() }).nullable(),
    ipv6: z.object({ ip: z.string() }).nullable(),
  }),
});

function hetznerServer(s: z.infer<typeof hServer>): ServerInfo {
  // Hetzner gives the server a /64; the server itself answers on ::1 of it.
  const net = s.public_net.ipv6?.ip.replace(/\/\d+$/, "");
  return {
    id: String(s.id),
    name: s.name,
    running: s.status === "running",
    ipv4: s.public_net.ipv4?.ip ?? null,
    ipv6: net ? `${net.replace(/::$/, "")}::1` : null,
  };
}

export function hetzner(token: string, fetch: FetchLike): Hosting {
  const call = client("hetzner", "https://api.hetzner.cloud/v1", token, fetch);
  const byName = (name: string) => `?name=${encodeURIComponent(name)}`;
  return {
    name: PROVIDER_NAMES.hetzner,
    async findSshKey(name) {
      const { ssh_keys } = await call(
        z.object({ ssh_keys: z.array(hSshKey) }),
        "GET",
        `/ssh_keys${byName(name)}`,
      );
      const key = ssh_keys.find((k) => k.name === name);
      return key ? { id: String(key.id), publicKey: key.public_key } : null;
    },
    async addSshKey(name, publicKey, slug) {
      const { ssh_key } = await call(z.object({ ssh_key: hSshKey }), "POST", "/ssh_keys", {
        name,
        public_key: publicKey,
        labels: { chainsaw: slug },
      });
      return { id: String(ssh_key.id) };
    },
    async findFirewall(name) {
      const { firewalls } = await call(
        z.object({ firewalls: z.array(hFirewall) }),
        "GET",
        `/firewalls${byName(name)}`,
      );
      const found = firewalls.find((f) => f.name === name);
      return found ? { id: String(found.id) } : null;
    },
    async addFirewall(name, slug) {
      const { firewall } = await call(z.object({ firewall: hFirewall }), "POST", "/firewalls", {
        name,
        labels: { chainsaw: slug },
        // With no outbound rules, Hetzner lets everything out.
        rules: OPEN_PORTS.map((port) => ({
          direction: "in",
          protocol: "tcp",
          port,
          source_ips: ANYWHERE,
        })),
      });
      return { id: String(firewall.id) };
    },
    async findServer(name) {
      const { servers } = await call(
        z.object({ servers: z.array(hServer) }),
        "GET",
        `/servers${byName(name)}`,
      );
      const found = servers.find((s) => s.name === name);
      return found ? hetznerServer(found) : null;
    },
    async createServer(server) {
      const { server: made } = await call(z.object({ server: hServer }), "POST", "/servers", {
        name: server.name,
        server_type: server.size,
        location: server.location,
        // Hetzner picks the build that matches the size's processor (x86 or Arm).
        image: "ubuntu-24.04",
        ssh_keys: [Number(server.sshKeyId)],
        firewalls: [{ firewall: Number(server.firewallId) }],
        user_data: server.userData,
        labels: { chainsaw: server.slug },
        public_net: { enable_ipv4: true, enable_ipv6: true },
      });
      return hetznerServer(made);
    },
  };
}

// DigitalOcean
const dKey = z.object({ id: z.number(), name: z.string(), public_key: z.string() });
const dFirewall = z.object({ id: z.string(), name: z.string() });
const dDroplet = z.object({
  id: z.number(),
  name: z.string(),
  status: z.string(),
  networks: z.object({
    v4: z.array(z.object({ ip_address: z.string(), type: z.string() })),
    v6: z.array(z.object({ ip_address: z.string(), type: z.string() })),
  }),
});

function droplet(d: z.infer<typeof dDroplet>): ServerInfo {
  return {
    id: String(d.id),
    name: d.name,
    running: d.status === "active",
    ipv4: d.networks.v4.find((n) => n.type === "public")?.ip_address ?? null,
    ipv6: d.networks.v6.find((n) => n.type === "public")?.ip_address ?? null,
  };
}

export function digitalocean(token: string, fetch: FetchLike): Hosting {
  const call = client("digitalocean", "https://api.digitalocean.com/v2", token, fetch);
  return {
    name: PROVIDER_NAMES.digitalocean,
    async findSshKey(name) {
      const { ssh_keys } = await call(
        z.object({ ssh_keys: z.array(dKey) }),
        "GET",
        "/account/keys?per_page=200",
      );
      const key = ssh_keys.find((k) => k.name === name);
      return key ? { id: String(key.id), publicKey: key.public_key } : null;
    },
    async addSshKey(name, publicKey) {
      const { ssh_key } = await call(z.object({ ssh_key: dKey }), "POST", "/account/keys", {
        name,
        public_key: publicKey,
      });
      return { id: String(ssh_key.id) };
    },
    async findFirewall(name) {
      const { firewalls } = await call(
        z.object({ firewalls: z.array(dFirewall) }),
        "GET",
        "/firewalls?per_page=200",
      );
      const found = firewalls.find((f) => f.name === name);
      return found ? { id: found.id } : null;
    },
    async addFirewall(name, slug) {
      const { firewall } = await call(z.object({ firewall: dFirewall }), "POST", "/firewalls", {
        name,
        // Applies to every droplet carrying the app's tag, so new servers are covered as made.
        tags: [slug],
        inbound_rules: OPEN_PORTS.map((ports) => ({
          protocol: "tcp",
          ports,
          sources: { addresses: ANYWHERE },
        })),
        outbound_rules: ["tcp", "udp", "icmp"].map((protocol) => ({
          protocol,
          ...(protocol === "icmp" ? {} : { ports: "all" }),
          destinations: { addresses: ANYWHERE },
        })),
      });
      return { id: firewall.id };
    },
    async findServer(name) {
      const { droplets } = await call(
        z.object({ droplets: z.array(dDroplet) }),
        "GET",
        `/droplets?name=${encodeURIComponent(name)}`,
      );
      const found = droplets.find((d) => d.name === name);
      return found ? droplet(found) : null;
    },
    async createServer(server) {
      const { droplet: made } = await call(z.object({ droplet: dDroplet }), "POST", "/droplets", {
        name: server.name,
        region: server.location,
        size: server.size,
        image: "ubuntu-24-04-x64",
        ssh_keys: [Number(server.sshKeyId)],
        user_data: server.userData,
        ipv6: true,
        monitoring: true,
        tags: [server.slug],
      });
      return droplet(made);
    },
  };
}

export function hostingFor(provider: Provider, token: string, fetch: FetchLike): Hosting {
  return provider === "hetzner" ? hetzner(token, fetch) : digitalocean(token, fetch);
}
