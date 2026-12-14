// The app's development tunnel on its own Cloudflare account (docs/adr/0044): one named tunnel per
// app, `dev.<domain>` to this computer's Metro and `dev-api.<domain>` to its API, so a phone reaches
// the development copy from any network at an address it can remember. Idempotent: the first run
// makes the tunnel and its two DNS records; every run sets the tunnel's ports to this folder's.
// It never changes a DNS record that points somewhere else.
import { z } from "zod";
import type { FetchLike } from "../keys/fake-fetch.ts";

const API = "https://api.cloudflare.com/client/v4";

/** A problem the owner can act on, in one plain sentence. */
export class TunnelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TunnelError";
  }
}

export interface DevTunnelOptions {
  accountId: string;
  apiToken: string;
  domain: string;
  slug: string;
  ports: { metro: string; api: string };
  fetch: FetchLike;
}

export interface DevTunnel {
  /** What `cloudflared tunnel run` needs (as TUNNEL_TOKEN); a secret: never print it. */
  token: string;
  metroUrl: string;
  apiUrl: string;
}

/** One level below the domain: Cloudflare's free certificate covers `*.<domain>` only. */
export function devTunnelHosts(domain: string): { metro: string; api: string } {
  return { metro: `dev.${domain}`, api: `dev-api.${domain}` };
}

const envelope = z.object({
  success: z.boolean(),
  errors: z.array(z.object({ code: z.number(), message: z.string() })).optional(),
  result: z.unknown().optional(),
});

async function call(
  options: DevTunnelOptions,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  let response: Response;
  try {
    response = await options.fetch(`${API}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${options.apiToken}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new TunnelError(
      "Couldn't reach Cloudflare: check this computer's internet connection, then try again.",
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new TunnelError(
      "Cloudflare didn't let the saved key do this: edit the token on Cloudflare to add Account · Cloudflare Tunnel · Edit (and Zone · DNS · Edit), then try again.",
    );
  }
  const parsed = envelope.safeParse(await response.json().catch(() => null));
  if (!response.ok || !parsed.success || !parsed.data.success) {
    // Cloudflare's own words name the problem (they never hold the token).
    const said = parsed.success ? parsed.data.errors?.[0]?.message : undefined;
    throw new TunnelError(
      said
        ? `Cloudflare said: ${said.replace(/\.$/, "")}.`
        : `Cloudflare answered ${String(response.status)}: try again in a minute.`,
    );
  }
  return parsed.data.result;
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success)
    throw new TunnelError("Cloudflare sent something unexpected: try again in a minute.");
  return result.data;
}

const idName = z.object({ id: z.string(), name: z.string() });
const record = z.object({
  id: z.string(),
  type: z.string(),
  content: z.string(),
  proxied: z.boolean().optional(),
});

export async function ensureDevTunnel(options: DevTunnelOptions): Promise<DevTunnel> {
  const { accountId, domain, slug, ports } = options;
  const account = `/accounts/${encodeURIComponent(accountId)}`;
  const hosts = devTunnelHosts(domain);

  const zones = parse(
    z.array(idName),
    await call(options, "GET", `/zones?name=${encodeURIComponent(domain)}`),
  );
  const zone = zones.find((z) => z.name === domain);
  if (!zone) {
    throw new TunnelError(
      `${domain} isn't on your Cloudflare account yet: add it on Cloudflare (Add a domain) and change its nameservers at the registrar, then try again.`,
    );
  }

  const name = `${slug}-dev`;
  const existing = parse(
    z.array(idName),
    await call(
      options,
      "GET",
      `${account}/cfd_tunnel?name=${encodeURIComponent(name)}&is_deleted=false`,
    ),
  ).find((t) => t.name === name);
  const tunnel =
    existing ??
    parse(
      idName,
      await call(options, "POST", `${account}/cfd_tunnel`, { name, config_src: "cloudflare" }),
    );

  await call(options, "PUT", `${account}/cfd_tunnel/${tunnel.id}/configurations`, {
    config: {
      ingress: [
        { hostname: hosts.metro, service: `http://localhost:${ports.metro}` },
        { hostname: hosts.api, service: `http://localhost:${ports.api}` },
        { service: "http_status:404" },
      ],
    },
  });

  const target = `${tunnel.id}.cfargotunnel.com`;
  for (const host of [hosts.metro, hosts.api]) {
    const records = parse(
      z.array(record),
      await call(options, "GET", `/zones/${zone.id}/dns_records?name=${encodeURIComponent(host)}`),
    );
    if (records.length === 0) {
      await call(options, "POST", `/zones/${zone.id}/dns_records`, {
        type: "CNAME",
        name: host,
        content: target,
        proxied: true,
      });
    } else if (records.some((r) => r.type === "CNAME" && r.content === target && !r.proxied)) {
      // Unproxied, the name resolves to the tunnel's internal address, which nothing answers.
      throw new TunnelError(
        `${host} points at the tunnel but isn't proxied: turn on the orange cloud for it on Cloudflare's DNS page, then try again.`,
      );
    } else if (!records.some((r) => r.type === "CNAME" && r.content === target)) {
      throw new TunnelError(
        `${host} is already used for something else on Cloudflare, so it was left alone: remove that record on Cloudflare if it isn't needed, then try again.`,
      );
    }
  }

  const token = parse(
    z.string(),
    await call(options, "GET", `${account}/cfd_tunnel/${tunnel.id}/token`),
  );
  return { token, metroUrl: `https://${hosts.metro}`, apiUrl: `https://${hosts.api}` };
}
