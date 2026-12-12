// What each server provider sells, read live from its API with the owner's saved key (docs/adr/0040):
// places, sizes and monthly prices. Reading the catalogue costs nothing; creating a server is the
// Provision step's job, behind the spending approval.
import { z } from "zod";
import type { FetchLike } from "../keys/fake-fetch.ts";

export const PROVIDERS = ["hetzner", "digitalocean"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const PROVIDER_NAMES: Record<Provider, string> = {
  hetzner: "Hetzner",
  digitalocean: "DigitalOcean",
};
/** The key (in the Keys step's catalogue) that reads each provider's catalogue. */
export const PROVIDER_KEYS: Record<Provider, { keyId: string; field: string }> = {
  hetzner: { keyId: "hetzner", field: "HCLOUD_TOKEN" },
  digitalocean: { keyId: "digitalocean", field: "DIGITALOCEAN_TOKEN" },
};

export type Zone = "europe" | "americas" | "asia-pacific" | "other";

export interface ServerLocation {
  id: string;
  name: string;
  zone: Zone;
}

export interface ServerOffer {
  id: string;
  label: string;
  vcpus: number;
  memoryGb: number;
  diskGb: number;
  architecture: "x86" | "arm";
  dedicated: boolean;
  /** Monthly price by location id, with VAT where the provider adds it and one IPv4 address. */
  prices: Record<string, number>;
}

export interface ServerCatalog {
  provider: Provider;
  currency: string;
  locations: ServerLocation[];
  offers: ServerOffer[];
}

/** A problem the owner can act on, in one plain sentence. */
export class ServersError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ServersError";
  }
}

const cents = (n: number) => Math.round(n * 100) / 100;

async function getJson(
  provider: Provider,
  url: string,
  token: string,
  fetch: FetchLike,
): Promise<unknown> {
  const name = PROVIDER_NAMES[provider];
  let response: Response;
  try {
    response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  } catch {
    throw new ServersError(
      `Couldn't reach ${name}: check this computer's internet connection, then try again.`,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new ServersError(`${name} didn't accept the saved key: save a new one on the Keys step.`);
  }
  if (!response.ok) {
    throw new ServersError(`${name} answered ${String(response.status)}: try again in a minute.`);
  }
  try {
    const body: unknown = await response.json();
    return body;
  } catch {
    // An HTML page from a proxy or captive portal, or a reply cut off mid-way.
    throw new ServersError(`${name} sent something unexpected: try again in a minute.`);
  }
}

function parse<T>(provider: Provider, schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ServersError(
      `${PROVIDER_NAMES[provider]} sent something unexpected: try again in a minute.`,
    );
  }
  return result.data;
}

// Hetzner (docs.hetzner.cloud/cloud.spec.json). Availability lives on each type's `locations`:
// the datacenters endpoint is gone since 2026-10-01.
const HETZNER_API = "https://api.hetzner.cloud/v1";
const money = z.object({ gross: z.string() });
const hetznerPagination = z.object({
  meta: z.object({ pagination: z.object({ next_page: z.number().nullable() }) }),
});
const hetznerLocations = hetznerPagination.extend({
  locations: z.array(
    z.object({ name: z.string(), city: z.string(), country: z.string(), network_zone: z.string() }),
  ),
});
const hetznerTypes = hetznerPagination.extend({
  server_types: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      cores: z.number(),
      memory: z.number(),
      disk: z.number(),
      cpu_type: z.string(),
      architecture: z.enum(["x86", "arm"]),
      prices: z.array(z.object({ location: z.string(), price_monthly: money })),
      locations: z.array(
        z.object({ name: z.string(), deprecation: z.unknown().optional(), available: z.boolean() }),
      ),
    }),
  ),
});
const hetznerPricing = z.object({
  pricing: z.object({
    currency: z.string(),
    primary_ips: z.array(
      z.object({
        type: z.string(),
        prices: z.array(z.object({ location: z.string(), price_monthly: money })),
      }),
    ),
  }),
});

async function hetznerAll<T extends z.infer<typeof hetznerPagination>>(
  path: string,
  schema: z.ZodType<T>,
  token: string,
  fetch: FetchLike,
): Promise<T[]> {
  const pages: T[] = [];
  let page: number | null = 1;
  while (page !== null && pages.length < 50) {
    const data: T = parse(
      "hetzner",
      schema,
      await getJson(
        "hetzner",
        `${HETZNER_API}${path}?per_page=50&page=${String(page)}`,
        token,
        fetch,
      ),
    );
    pages.push(data);
    page = data.meta.pagination.next_page;
  }
  return pages;
}

function hetznerZone(networkZone: string): Zone {
  if (networkZone.startsWith("eu")) return "europe";
  if (networkZone.startsWith("us")) return "americas";
  if (networkZone.startsWith("ap")) return "asia-pacific";
  return "other";
}

export async function hetznerCatalog(
  token: string,
  fetch: FetchLike = globalThis.fetch,
): Promise<ServerCatalog> {
  const [locationPages, typePages, pricing] = await Promise.all([
    hetznerAll("/locations", hetznerLocations, token, fetch),
    hetznerAll("/server_types", hetznerTypes, token, fetch),
    getJson("hetzner", `${HETZNER_API}/pricing`, token, fetch).then((d) =>
      parse("hetzner", hetznerPricing, d),
    ),
  ]);
  const ipv4 = new Map(
    (pricing.pricing.primary_ips.find((p) => p.type === "ipv4")?.prices ?? []).map((p) => [
      p.location,
      Number(p.price_monthly.gross),
    ]),
  );
  const offers: ServerOffer[] = [];
  for (const t of typePages.flatMap((p) => p.server_types)) {
    const prices: Record<string, number> = {};
    for (const place of t.locations) {
      // A missing `deprecation` means the same as null: not deprecated.
      if (!place.available || place.deprecation != null) continue;
      const price = t.prices.find((p) => p.location === place.name);
      if (!price) continue;
      prices[place.name] = cents(Number(price.price_monthly.gross) + (ipv4.get(place.name) ?? 0));
    }
    if (Object.keys(prices).length === 0) continue;
    offers.push({
      id: t.name,
      label: t.description,
      vcpus: t.cores,
      memoryGb: t.memory,
      diskGb: t.disk,
      architecture: t.architecture,
      dedicated: t.cpu_type === "dedicated",
      prices,
    });
  }
  const sold = new Set(offers.flatMap((o) => Object.keys(o.prices)));
  const locations = locationPages
    .flatMap((p) => p.locations)
    .filter((l) => sold.has(l.name))
    .map((l) => ({
      id: l.name,
      name: `${l.city}, ${l.country}`,
      zone: hetznerZone(l.network_zone),
    }));
  return { provider: "hetzner", currency: pricing.pricing.currency, locations, offers };
}

// DigitalOcean (docs.digitalocean.com/reference/api/reference/sizes, /regions). Prices are USD;
// memory is in MB. Every Droplet comes with a public IPv4 address at no extra cost.
const DIGITALOCEAN_API = "https://api.digitalocean.com/v2";
// `pages` (and `next`) are optional: a list that fits on one page has `links: {}`.
const doLinks = z.object({
  links: z.object({ pages: z.object({ next: z.string().optional() }).optional() }).optional(),
});
const doRegions = doLinks.extend({
  regions: z.array(z.object({ slug: z.string(), name: z.string(), available: z.boolean() })),
});
const doSizes = doLinks.extend({
  sizes: z.array(
    z.object({
      slug: z.string(),
      vcpus: z.number(),
      memory: z.number(),
      disk: z.number(),
      price_monthly: z.number(),
      regions: z.array(z.string()),
      available: z.boolean(),
      gpu_info: z.unknown().optional(),
    }),
  ),
});

async function doAll<T extends z.infer<typeof doLinks>>(
  path: string,
  schema: z.ZodType<T>,
  token: string,
  fetch: FetchLike,
): Promise<T[]> {
  const pages: T[] = [];
  let url: string | undefined = `${DIGITALOCEAN_API}${path}?per_page=200`;
  while (url && pages.length < 50) {
    // Only follow links back to the API itself: the token goes with each request.
    if (!url.startsWith(`${DIGITALOCEAN_API}/`)) break;
    const data: T = parse("digitalocean", schema, await getJson("digitalocean", url, token, fetch));
    pages.push(data);
    url = data.links?.pages?.next;
  }
  return pages;
}

function doZone(slug: string): Zone {
  if (/^(ams|fra|lon)/.test(slug)) return "europe";
  if (/^(nyc|sfo|tor|atl)/.test(slug)) return "americas";
  if (/^(sgp|blr|syd)/.test(slug)) return "asia-pacific";
  return "other";
}

export async function digitaloceanCatalog(
  token: string,
  fetch: FetchLike = globalThis.fetch,
): Promise<ServerCatalog> {
  const [regionPages, sizePages] = await Promise.all([
    doAll("/regions", doRegions, token, fetch),
    doAll("/sizes", doSizes, token, fetch),
  ]);
  const open = regionPages.flatMap((p) => p.regions).filter((r) => r.available);
  const openSlugs = new Set(open.map((r) => r.slug));
  const offers: ServerOffer[] = sizePages
    .flatMap((p) => p.sizes)
    .filter((s) => s.available && s.gpu_info === undefined)
    .map((s) => ({
      id: s.slug,
      label: s.slug,
      vcpus: s.vcpus,
      memoryGb: cents(s.memory / 1024),
      diskGb: s.disk,
      architecture: "x86" as const,
      dedicated: !s.slug.startsWith("s-"),
      prices: Object.fromEntries(
        s.regions.filter((r) => openSlugs.has(r)).map((r) => [r, cents(s.price_monthly)]),
      ),
    }))
    .filter((o) => Object.keys(o.prices).length > 0);
  const sold = new Set(offers.flatMap((o) => Object.keys(o.prices)));
  const locations = open
    .filter((r) => sold.has(r.slug))
    .map((r) => ({ id: r.slug, name: r.name, zone: doZone(r.slug) }));
  return { provider: "digitalocean", currency: "USD", locations, offers };
}

export function fetchCatalog(
  provider: Provider,
  token: string,
  fetch: FetchLike = globalThis.fetch,
): Promise<ServerCatalog> {
  return provider === "hetzner" ? hetznerCatalog(token, fetch) : digitaloceanCatalog(token, fetch);
}

/**
 * What a server must have (docs/adr/0017): one server for staging, production and the release
 * controller needs 4 vCPU / 8 GB; a separate staging server needs half.
 */
export const SIZE_FLOORS = {
  shared: { vcpus: 4, memoryGb: 8 },
  production: { vcpus: 4, memoryGb: 8 },
  staging: { vcpus: 2, memoryGb: 4 },
} as const;
export type ServerRole = keyof typeof SIZE_FLOORS;

export function bigEnough(offer: ServerOffer, role: ServerRole): boolean {
  const floor = SIZE_FLOORS[role];
  return offer.vcpus >= floor.vcpus && offer.memoryGb >= floor.memoryGb;
}

/** True when `a` sorts strictly before `b`, comparing element by element. */
function before(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/**
 * The cheapest big-enough server, preferring the zone (near the app's users) over the
 * architecture (the same as this computer's, so images build without emulation).
 */
export function recommend(
  catalog: ServerCatalog,
  prefer: { zone: Zone; architecture: "x86" | "arm"; role: ServerRole },
): { location: string; offer: string } | null {
  const zoneOf = new Map(catalog.locations.map((l, i) => [l.id, { zone: l.zone, order: i }]));
  let best: { key: number[]; location: string; offer: string } | null = null;
  for (const offer of catalog.offers) {
    if (!bigEnough(offer, prefer.role)) continue;
    for (const [location, price] of Object.entries(offer.prices)) {
      const where = zoneOf.get(location);
      if (!where) continue;
      const key = [
        where.zone === prefer.zone ? 0 : 1,
        offer.architecture === prefer.architecture ? 0 : 1,
        price,
        where.order,
      ];
      if (best === null || before(key, best.key)) best = { key, location, offer: offer.id };
    }
  }
  return best ? { location: best.location, offer: best.offer } : null;
}
