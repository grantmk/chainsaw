// Stand-ins for Hetzner's and DigitalOcean's catalogues, for tests and the Assistant's e2e server.
// Shapes follow docs.hetzner.cloud/cloud.spec.json and DigitalOcean's API reference (2026-12-11).
// A bearer token starting "good" is accepted.
import { on, type FakeCall, type FakeReply, type FakeRoute } from "../keys/fake-fetch.ts";

const good = (call: FakeCall) => /^Bearer good/.test(call.headers.get("authorization") ?? "");
const refused: FakeReply = { status: 401, json: { error: { code: "unauthorized" } } };

const price = (location: string, gross: string) => ({
  location,
  price_hourly: { net: "0.0100", gross: "0.0100" },
  price_monthly: { net: gross, gross },
  included_traffic: 21990232555520,
  price_per_tb_traffic: { net: "1.0000", gross: "1.1900" },
});
const place = (id: number, name: string, extra: { available?: boolean; old?: boolean } = {}) => ({
  id,
  name,
  deprecation: extra.old
    ? { announced: "2026-01-01T00:00:00Z", unavailable_after: "2027-01-01T00:00:00Z" }
    : null,
  recommended: false,
  available: extra.available ?? true,
});
const type = (
  name: string,
  cores: number,
  memory: number,
  disk: number,
  architecture: "x86" | "arm",
  gross: string,
  locations: ReturnType<typeof place>[],
  cpuType: "shared" | "dedicated" = "shared",
) => ({
  id: name.length,
  name,
  description: name.toUpperCase(),
  cores,
  memory,
  disk,
  prices: locations.map((l) => price(l.name, gross)),
  storage_type: "local",
  cpu_type: cpuType,
  category: cpuType === "shared" ? "Shared vCPU" : "Dedicated vCPU",
  architecture,
  deprecation: null,
  locations,
});

export const HETZNER_TYPES = [
  type("cx22", 2, 4, 40, "x86", "3.7900", [place(1, "fsn1", { old: true })]),
  type("cx33", 4, 8, 80, "x86", "6.4900", [place(1, "fsn1"), place(2, "nbg1")]),
  type("cax21", 4, 8, 80, "arm", "7.4900", [
    place(1, "fsn1"),
    place(2, "nbg1", { available: false }),
  ]),
  type("cpx31", 4, 8, 160, "x86", "15.9900", [place(4, "ash")]),
  type("ccx13", 2, 8, 80, "x86", "14.9900", [place(1, "fsn1")], "dedicated"),
];

const HETZNER_LOCATIONS = [
  { id: 1, name: "fsn1", city: "Falkenstein", country: "DE", network_zone: "eu-central" },
  { id: 2, name: "nbg1", city: "Nuremberg", country: "DE", network_zone: "eu-central" },
  { id: 4, name: "ash", city: "Ashburn, VA", country: "US", network_zone: "us-east" },
].map((l) => ({ ...l, description: `${l.city} DC`, latitude: 0, longitude: 0 }));

function page<T>(call: FakeCall, list: T[], limit: number) {
  const perPage = Math.min(Number(call.url.searchParams.get("per_page") ?? 25), limit);
  const n = Number(call.url.searchParams.get("page") ?? 1);
  const last = Math.max(1, Math.ceil(list.length / perPage));
  return {
    items: list.slice((n - 1) * perPage, n * perPage),
    pagination: {
      page: n,
      per_page: perPage,
      previous_page: n > 1 ? n - 1 : null,
      next_page: n < last ? n + 1 : null,
      last_page: last,
      total_entries: list.length,
    },
  };
}

export function fakeHetzner(options: { perPage?: number } = {}): FakeRoute[] {
  const limit = options.perPage ?? 50;
  return [
    on("GET api.hetzner.cloud/v1/locations", (call) => {
      if (!good(call)) return refused;
      const p = page(call, HETZNER_LOCATIONS, limit);
      return { json: { locations: p.items, meta: { pagination: p.pagination } } };
    }),
    on("GET api.hetzner.cloud/v1/server_types", (call) => {
      if (!good(call)) return refused;
      const p = page(call, HETZNER_TYPES, limit);
      return { json: { server_types: p.items, meta: { pagination: p.pagination } } };
    }),
    on("GET api.hetzner.cloud/v1/pricing", (call) =>
      good(call)
        ? {
            json: {
              pricing: {
                currency: "EUR",
                vat_rate: "19.00",
                primary_ips: [
                  {
                    type: "ipv4",
                    prices: ["fsn1", "nbg1", "ash"].map((location) => ({
                      location,
                      price_hourly: { net: "0.0010", gross: "0.0010" },
                      price_monthly: { net: "0.5000", gross: "0.6100" },
                    })),
                  },
                  { type: "ipv6", prices: [] },
                ],
              },
            },
          }
        : refused,
    ),
  ];
}

const DO_REGIONS = [
  { slug: "fra1", name: "Frankfurt 1", available: true },
  { slug: "nyc3", name: "New York 3", available: true },
  { slug: "sfo1", name: "San Francisco 1", available: false },
].map((r) => ({ ...r, features: ["backups", "ipv6"], sizes: [] }));

const sizeOf = (
  slug: string,
  vcpus: number,
  memory: number,
  disk: number,
  priceMonthly: number,
  regions: string[],
  extra: Record<string, unknown> = {},
) => ({
  slug,
  vcpus,
  memory,
  disk,
  transfer: 4,
  price_monthly: priceMonthly,
  price_hourly: priceMonthly / 730,
  regions,
  available: true,
  description: "Basic",
  ...extra,
});

const DO_SIZES = [
  sizeOf("s-2vcpu-4gb", 2, 4096, 80, 24, ["fra1", "nyc3"]),
  sizeOf("s-4vcpu-8gb", 4, 8192, 160, 48, ["fra1", "nyc3", "sfo1"]),
  sizeOf("gpu-h100x1-80gb", 20, 245760, 720, 2500, ["nyc3"], {
    gpu_info: { count: 1, model: "nvidia_h100", vram: { amount: 80, unit: "gib" } },
  }),
  sizeOf("s-old", 4, 8192, 160, 40, ["fra1"], { available: false }),
];

function doPage<T>(call: FakeCall, key: string, list: T[], limit: number) {
  const perPage = Math.min(Number(call.url.searchParams.get("per_page") ?? 20), limit);
  const n = Number(call.url.searchParams.get("page") ?? 1);
  const next = n * perPage < list.length;
  const url = new URL(call.url.href);
  url.searchParams.set("page", String(n + 1));
  return {
    [key]: list.slice((n - 1) * perPage, n * perPage),
    // A list that fits on one page comes back with "links": {} (pages is optional in the spec).
    links: next ? { pages: { next: url.href } } : {},
    meta: { total: list.length },
  };
}

export function fakeDigitalOcean(options: { perPage?: number } = {}): FakeRoute[] {
  const max = options.perPage ?? 200;
  return [
    on("GET api.digitalocean.com/v2/regions", (call) =>
      good(call) ? { json: doPage(call, "regions", DO_REGIONS, max) } : refused,
    ),
    on("GET api.digitalocean.com/v2/sizes", (call) =>
      good(call) ? { json: doPage(call, "sizes", DO_SIZES, max) } : refused,
    ),
  ];
}
