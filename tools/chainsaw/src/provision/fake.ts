// Stand-ins for the APIs provisioning calls (docs/adr/0047), keeping what's made in memory, for
// tests and the Assistant's e2e server. Shapes follow each API's reference (2026-12-17); a bearer
// token starting "good" is accepted. With the catalogue fakes from servers/fake.ts for prices.
import { on, type FakeCall, type FakeReply, type FakeRoute } from "../keys/fake-fetch.ts";
import { fakeDigitalOcean, fakeHetzner } from "../servers/fake.ts";
import { SshError, type SshRun } from "./ssh.ts";

const good = (call: FakeCall) => /^Bearer good/.test(call.headers.get("authorization") ?? "");
const refused: FakeReply = {
  status: 401,
  json: { error: { code: "unauthorized", message: "unauthorized" } },
};
const body = (call: FakeCall): Record<string, unknown> =>
  JSON.parse(call.body) as Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

export interface FakeZone {
  id: string;
  name: string;
  status: "pending" | "active";
  name_servers: string[];
}
export interface FakeRecord {
  id: string;
  type: string;
  name: string;
  content: string;
  proxied: boolean;
}
export interface FakeServer {
  id: number;
  name: string;
  size: string;
  location: string;
  running: boolean;
  ipv4: string;
  userData: string;
}

/** Everything the fakes have made, for tests to look at and change. */
export interface FakeWorld {
  zones: FakeZone[];
  records: FakeRecord[];
  sshKeys: { id: number; name: string; public_key: string }[];
  firewalls: { id: number; name: string }[];
  servers: FakeServer[];
  /** How many reads a new server answers "starting" before it's running. */
  startReads: number;
  /** How many reads a new zone answers "pending" before the nameservers count as changed. */
  zoneActiveAfterReads: number;
}

export function fakeWorld(
  options: Partial<Pick<FakeWorld, "zoneActiveAfterReads">> = {},
): FakeWorld {
  return {
    zones: [],
    records: [],
    sshKeys: [],
    firewalls: [],
    servers: [],
    startReads: 1,
    zoneActiveAfterReads: options.zoneActiveAfterReads ?? Infinity,
  };
}

const cfOk = (result: unknown): FakeReply => ({ json: { success: true, errors: [], result } });
const cfRefused: FakeReply = {
  status: 403,
  json: { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
};

export function fakeCloudflare(world: FakeWorld): FakeRoute[] {
  let n = 0;
  const id = () => `cf${String(++n)}`;
  return [
    on("GET api.cloudflare.com/client/v4/zones", (call) => {
      if (!good(call)) return cfRefused;
      const name = call.url.searchParams.get("name");
      const found = world.zones.filter((z) => z.name === name);
      for (const zone of found as (FakeZone & { reads?: number })[]) {
        zone.reads = (zone.reads ?? 0) + 1;
        if (zone.reads >= world.zoneActiveAfterReads) zone.status = "active";
      }
      return cfOk(
        found.map(({ id, name, status, name_servers }) => ({ id, name, status, name_servers })),
      );
    }),
    on("POST api.cloudflare.com/client/v4/zones", (call) => {
      if (!good(call)) return cfRefused;
      const zone: FakeZone = {
        id: id(),
        name: str(body(call).name),
        status: "pending",
        name_servers: ["ada.ns.cloudflare.com", "bob.ns.cloudflare.com"],
      };
      world.zones.push(zone);
      return cfOk(zone);
    }),
    on("GET api.cloudflare.com/client/v4/zones/*/dns_records", (call) => {
      if (!good(call)) return cfRefused;
      const name = call.url.searchParams.get("name");
      return cfOk(world.records.filter((r) => r.name === name));
    }),
    on("POST api.cloudflare.com/client/v4/zones/*/dns_records", (call) => {
      if (!good(call)) return cfRefused;
      const b = body(call);
      const record: FakeRecord = {
        id: id(),
        type: str(b.type),
        name: str(b.name),
        content: str(b.content),
        proxied: b.proxied === true,
      };
      world.records.push(record);
      return cfOk(record);
    }),
    on("PATCH api.cloudflare.com/client/v4/zones/*/dns_records/*", (call) => {
      if (!good(call)) return cfRefused;
      const record = world.records.find((r) => call.url.pathname.endsWith(`/${r.id}`));
      if (!record)
        return {
          status: 404,
          json: { success: false, errors: [{ code: 81044, message: "Record not found" }] },
        };
      record.content = str(body(call).content);
      return cfOk(record);
    }),
  ];
}

/** Each read of a new server counts down to running. */
function read(world: FakeWorld, server: FakeServer & { reads?: number }): FakeServer {
  server.reads = (server.reads ?? 0) + 1;
  if (server.reads > world.startReads) server.running = true;
  return server;
}

const hServer = (s: FakeServer) => ({
  id: s.id,
  name: s.name,
  status: s.running ? "running" : "initializing",
  public_net: { ipv4: { ip: s.ipv4 }, ipv6: { ip: `2a01:4f8:c0c:${s.id.toString(16)}::/64` } },
});

export function fakeHetznerWorld(world: FakeWorld): FakeRoute[] {
  let n = 100;
  return [
    ...fakeHetzner(),
    on("GET api.hetzner.cloud/v1/ssh_keys", (call) =>
      good(call)
        ? {
            json: {
              ssh_keys: world.sshKeys.filter((k) => k.name === call.url.searchParams.get("name")),
            },
          }
        : refused,
    ),
    on("POST api.hetzner.cloud/v1/ssh_keys", (call) => {
      if (!good(call)) return refused;
      const key = { id: ++n, name: str(body(call).name), public_key: str(body(call).public_key) };
      world.sshKeys.push(key);
      return { status: 201, json: { ssh_key: key } };
    }),
    on("GET api.hetzner.cloud/v1/firewalls", (call) =>
      good(call)
        ? {
            json: {
              firewalls: world.firewalls.filter(
                (f) => f.name === call.url.searchParams.get("name"),
              ),
            },
          }
        : refused,
    ),
    on("POST api.hetzner.cloud/v1/firewalls", (call) => {
      if (!good(call)) return refused;
      const firewall = { id: ++n, name: str(body(call).name) };
      world.firewalls.push(firewall);
      return { status: 201, json: { firewall } };
    }),
    on("GET api.hetzner.cloud/v1/servers", (call) =>
      good(call)
        ? {
            json: {
              servers: world.servers
                .filter((s) => s.name === call.url.searchParams.get("name"))
                .map((s) => hServer(read(world, s))),
            },
          }
        : refused,
    ),
    on("POST api.hetzner.cloud/v1/servers", (call) => {
      if (!good(call)) return refused;
      const b = body(call);
      const id = ++n;
      const server: FakeServer = {
        id,
        name: str(b.name),
        size: str(b.server_type),
        location: str(b.location),
        running: false,
        ipv4: `203.0.113.${String(id % 250)}`,
        userData: str(b.user_data),
      };
      world.servers.push(server);
      return { status: 201, json: { server: hServer(server) } };
    }),
  ];
}

const droplet = (s: FakeServer) => ({
  id: s.id,
  name: s.name,
  status: s.running ? "active" : "new",
  networks: {
    v4: [{ ip_address: s.ipv4, type: "public" }],
    v6: [{ ip_address: `2604:a880:4:1d0::${s.id.toString(16)}`, type: "public" }],
  },
});

export function fakeDigitalOceanWorld(world: FakeWorld): FakeRoute[] {
  let n = 500;
  return [
    ...fakeDigitalOcean(),
    on("GET api.digitalocean.com/v2/account/keys", (call) =>
      good(call)
        ? { json: { ssh_keys: world.sshKeys, links: {}, meta: { total: world.sshKeys.length } } }
        : refused,
    ),
    on("POST api.digitalocean.com/v2/account/keys", (call) => {
      if (!good(call)) return refused;
      const key = { id: ++n, name: str(body(call).name), public_key: str(body(call).public_key) };
      world.sshKeys.push(key);
      return { status: 201, json: { ssh_key: key } };
    }),
    on("GET api.digitalocean.com/v2/firewalls", (call) =>
      good(call)
        ? {
            json: {
              firewalls: world.firewalls.map((f) => ({ ...f, id: String(f.id) })),
              links: {},
              meta: { total: world.firewalls.length },
            },
          }
        : refused,
    ),
    on("POST api.digitalocean.com/v2/firewalls", (call) => {
      if (!good(call)) return refused;
      const firewall = { id: ++n, name: str(body(call).name) };
      world.firewalls.push(firewall);
      return { status: 202, json: { firewall: { ...firewall, id: String(firewall.id) } } };
    }),
    on("GET api.digitalocean.com/v2/droplets", (call) =>
      good(call)
        ? {
            json: {
              droplets: world.servers
                .filter((s) => s.name === call.url.searchParams.get("name"))
                .map((s) => droplet(read(world, s))),
              links: {},
              meta: { total: 0 },
            },
          }
        : refused,
    ),
    on("POST api.digitalocean.com/v2/droplets", (call) => {
      if (!good(call)) return refused;
      const b = body(call);
      const id = ++n;
      const server: FakeServer = {
        id,
        name: str(b.name),
        size: str(b.size),
        location: str(b.region),
        running: false,
        ipv4: `198.51.100.${String(id % 250)}`,
        userData: str(b.user_data),
      };
      world.servers.push(server);
      return { status: 202, json: { droplet: droplet(server) } };
    }),
  ];
}

/**
 * A stand-in for SSH to the fake servers: a server answers once it's running, and its setup is
 * done after `setupChecks` connections. `refuse` makes every server turn the key away.
 */
export function fakeSsh(
  world: FakeWorld,
  options: { setupChecks?: number; refuse?: boolean; hostKey?: string } = {},
): SshRun & { commands: string[] } {
  const commands: string[] = [];
  let connections = 0;
  const run: SshRun = (target, command) => {
    commands.push(`${target.user}@${target.host}: ${command}`);
    const server = world.servers.find((s) => s.ipv4 === target.host);
    if (!server?.running)
      return Promise.reject(new SshError("connect ECONNREFUSED", "unreachable"));
    if (options.refuse)
      return Promise.reject(new SshError("All configured authentication methods failed", "denied"));
    const hostKey = options.hostKey ?? `SHA256:fake-${String(server.id)}`;
    if (target.hostKey && target.hostKey !== hostKey) {
      return Promise.reject(new SshError("Host key verification failed", "host-key"));
    }
    connections += 1;
    const done = command.includes("--wait") || connections > (options.setupChecks ?? 1);
    return Promise.resolve({
      code: 0,
      stdout: `status: ${done ? "done" : "running"}\nDocker version 29.1.3, build abc\n`,
      hostKey,
    });
  };
  return Object.assign(run, { commands });
}
