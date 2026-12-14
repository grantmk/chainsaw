import { expect, test } from "vitest";
import { fakeFetch, on, type FakeCall } from "../keys/fake-fetch.ts";
import { devTunnelHosts, ensureDevTunnel } from "./dev-tunnel.ts";

const CF = "api.cloudflare.com/client/v4";
const base = {
  accountId: "acc1",
  apiToken: "cf-token",
  domain: "example.com",
  slug: "my-app",
  ports: { metro: "8081", api: "3000" },
};
const ok = (result: unknown) => ({ json: { success: true, errors: [], result } });
const zone = on(`GET ${CF}/zones`, ok([{ id: "zone1", name: "example.com" }]));
const token = on(`GET ${CF}/accounts/acc1/cfd_tunnel/*/token`, ok("run-token"));
const config = on(`PUT ${CF}/accounts/acc1/cfd_tunnel/*/configurations`, ok({}));
const body = (call: FakeCall): unknown => JSON.parse(call.body);

test("the addresses are dev. and dev-api., one level deep so Cloudflare's free certificate covers them", () => {
  expect(devTunnelHosts("example.com")).toEqual({
    metro: "dev.example.com",
    api: "dev-api.example.com",
  });
});

test("the first time, it makes the tunnel, points both addresses at it and returns the run token", async () => {
  const { fetch, calls } = fakeFetch(
    zone,
    on(`GET ${CF}/accounts/acc1/cfd_tunnel`, ok([])),
    on(`POST ${CF}/accounts/acc1/cfd_tunnel`, ok({ id: "t1", name: "my-app-dev" })),
    token,
    config,
    on(`GET ${CF}/zones/zone1/dns_records`, ok([])),
    on(`POST ${CF}/zones/zone1/dns_records`, ok({ id: "r" })),
  );
  const tunnel = await ensureDevTunnel({ ...base, fetch });
  expect(tunnel).toEqual({
    token: "run-token",
    metroUrl: "https://dev.example.com",
    apiUrl: "https://dev-api.example.com",
  });

  const made = calls.find((c) => c.method === "POST" && c.url.pathname.endsWith("/cfd_tunnel"));
  expect(made && body(made)).toEqual({ name: "my-app-dev", config_src: "cloudflare" });
  const ingress = calls.find((c) => c.method === "PUT");
  expect(ingress && body(ingress)).toEqual({
    config: {
      ingress: [
        { hostname: "dev.example.com", service: "http://localhost:8081" },
        { hostname: "dev-api.example.com", service: "http://localhost:3000" },
        { service: "http_status:404" },
      ],
    },
  });
  const records = calls.filter(
    (c) => c.method === "POST" && c.url.pathname.endsWith("dns_records"),
  );
  expect(records.map(body)).toEqual([
    { type: "CNAME", name: "dev.example.com", content: "t1.cfargotunnel.com", proxied: true },
    { type: "CNAME", name: "dev-api.example.com", content: "t1.cfargotunnel.com", proxied: true },
  ]);
  // The token never travels in a URL.
  expect(calls.every((c) => !c.url.href.includes("cf-token"))).toBe(true);
});

test("the next time, it reuses the tunnel and its addresses, and only updates the ports", async () => {
  const { fetch, calls } = fakeFetch(
    zone,
    on(`GET ${CF}/accounts/acc1/cfd_tunnel`, ok([{ id: "t1", name: "my-app-dev" }])),
    token,
    config,
    on(`GET ${CF}/zones/zone1/dns_records`, (call) =>
      ok([
        {
          id: "r",
          type: "CNAME",
          name: call.url.searchParams.get("name"),
          content: "t1.cfargotunnel.com",
          proxied: true,
        },
      ]),
    ),
  );
  await ensureDevTunnel({ ...base, ports: { metro: "8181", api: "3100" }, fetch });
  expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  const ingress = calls.find((c) => c.method === "PUT");
  expect(JSON.stringify(ingress && body(ingress))).toContain("http://localhost:8181");
});

test("an address already used for something else is left alone, and it says so", async () => {
  const { fetch, calls } = fakeFetch(
    zone,
    on(`GET ${CF}/accounts/acc1/cfd_tunnel`, ok([{ id: "t1", name: "my-app-dev" }])),
    token,
    config,
    on(`GET ${CF}/zones/zone1/dns_records`, ok([{ id: "r", type: "A", content: "203.0.113.9" }])),
  );
  await expect(ensureDevTunnel({ ...base, fetch })).rejects.toThrow(
    "dev.example.com is already used for something else on Cloudflare",
  );
  expect(calls.filter((c) => c.method === "POST" || c.method === "DELETE")).toEqual([]);
});

test("a domain that isn't on Cloudflare yet says what to do", async () => {
  const { fetch } = fakeFetch(on(`GET ${CF}/zones`, ok([])));
  await expect(ensureDevTunnel({ ...base, fetch })).rejects.toThrow(
    "example.com isn't on your Cloudflare account yet",
  );
});

test("a token without the tunnel permission says which permission to add", async () => {
  const { fetch } = fakeFetch(
    zone,
    on(`GET ${CF}/accounts/acc1/cfd_tunnel`, {
      status: 403,
      json: { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
    }),
  );
  await expect(ensureDevTunnel({ ...base, fetch })).rejects.toThrow("Cloudflare Tunnel · Edit");
});

test("a record to the tunnel that Cloudflare doesn't proxy wouldn't work, so it says so", async () => {
  const { fetch } = fakeFetch(
    zone,
    on(`GET ${CF}/accounts/acc1/cfd_tunnel`, ok([{ id: "t1", name: "my-app-dev" }])),
    token,
    config,
    on(`GET ${CF}/zones/zone1/dns_records`, (call) =>
      ok([
        {
          id: "r",
          type: "CNAME",
          name: call.url.searchParams.get("name"),
          content: "t1.cfargotunnel.com",
          proxied: false,
        },
      ]),
    ),
  );
  await expect(ensureDevTunnel({ ...base, fetch })).rejects.toThrow(
    "dev.example.com points at the tunnel but isn't proxied",
  );
});

test("Cloudflare's own explanation is passed on", async () => {
  const { fetch } = fakeFetch(
    zone,
    on(`GET ${CF}/accounts/acc1/cfd_tunnel`, ok([])),
    on(`POST ${CF}/accounts/acc1/cfd_tunnel`, {
      status: 400,
      json: { success: false, errors: [{ code: 1013, message: "Tunnel name already exists" }] },
    }),
  );
  await expect(ensureDevTunnel({ ...base, fetch })).rejects.toThrow(
    "Cloudflare said: Tunnel name already exists.",
  );
});
