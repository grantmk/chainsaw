import { describe, expect, it } from "vitest";
import { fakeFetch, on } from "../keys/fake-fetch.ts";
import {
  digitaloceanCatalog,
  hetznerCatalog,
  recommend,
  ServersError,
  type ServerCatalog,
} from "./catalog.ts";
import { fakeDigitalOcean, fakeHetzner, HETZNER_TYPES } from "./fake.ts";

const offer = (catalog: ServerCatalog, id: string) => {
  const found = catalog.offers.find((o) => o.id === id);
  if (!found) throw new Error(`no offer ${id}`);
  return found;
};

describe("Hetzner catalog", () => {
  it("lists the types for sale in each location, with the monthly price including an IPv4 address", async () => {
    const { fetch, calls } = fakeFetch(...fakeHetzner());
    const catalog = await hetznerCatalog("good-token", fetch);
    expect(catalog.provider).toBe("hetzner");
    expect(catalog.currency).toBe("EUR");
    expect(catalog.locations.map((l) => l.id)).toEqual(["fsn1", "nbg1", "ash"]);
    expect(catalog.locations[0]).toEqual({
      id: "fsn1",
      name: "Falkenstein, DE",
      zone: "europe",
    });
    expect(catalog.locations[2]?.zone).toBe("americas");
    const cx33 = offer(catalog, "cx33");
    expect(cx33).toMatchObject({ vcpus: 4, memoryGb: 8, diskGb: 80, architecture: "x86" });
    // 6.4900 server + 0.6100 IPv4, gross.
    expect(cx33.prices).toEqual({ fsn1: 7.1, nbg1: 7.1 });
    expect(calls.every((c) => c.headers.get("authorization") === "Bearer good-token")).toBe(true);
  });

  it("leaves out types that are deprecated or sold out in a location", async () => {
    const { fetch } = fakeFetch(...fakeHetzner());
    const catalog = await hetznerCatalog("good-token", fetch);
    // cax21 is sold out in nbg1; cx22 is deprecated everywhere.
    expect(Object.keys(offer(catalog, "cax21").prices)).toEqual(["fsn1"]);
    expect(catalog.offers.map((o) => o.id)).not.toContain("cx22");
  });

  it("reads every page", async () => {
    const { fetch, calls } = fakeFetch(...fakeHetzner({ perPage: 2 }));
    const catalog = await hetznerCatalog("good-token", fetch);
    expect(catalog.offers.map((o) => o.id).sort()).toEqual(["cax21", "ccx13", "cpx31", "cx33"]);
    expect(calls.filter((c) => c.url.pathname === "/v1/server_types").length).toBeGreaterThan(1);
  });

  it("says plainly when Hetzner answers with something that isn't JSON", async () => {
    const { fetch } = fakeFetch(
      on("GET api.hetzner.cloud/*/*", { text: "<html>captive portal</html>" }),
    );
    await expect(hetznerCatalog("good-token", fetch)).rejects.toThrow(
      "Hetzner sent something unexpected: try again in a minute.",
    );
  });

  it("counts a location without a deprecation field as for sale", async () => {
    const { fetch } = fakeFetch(
      on("GET api.hetzner.cloud/v1/server_types", (call) => {
        const types = HETZNER_TYPES.filter((t) => t.name === "cx33").map((t) => ({
          ...t,
          locations: t.locations.map(({ deprecation: _gone, ...rest }) => rest),
        }));
        return call.headers.get("authorization") === "Bearer good-token"
          ? { json: { server_types: types, meta: { pagination: { next_page: null } } } }
          : { status: 401 };
      }),
      ...fakeHetzner(),
    );
    const catalog = await hetznerCatalog("good-token", fetch);
    expect(Object.keys(offer(catalog, "cx33").prices)).toEqual(["fsn1", "nbg1"]);
  });

  it("says plainly when the key is refused or Hetzner can't be reached", async () => {
    const refused = fakeFetch(...fakeHetzner()).fetch;
    await expect(hetznerCatalog("bad-token", refused)).rejects.toThrow(
      "Hetzner didn't accept the saved key: save a new one on the Keys step.",
    );
    const offline = () => Promise.reject(new TypeError("fetch failed"));
    await expect(hetznerCatalog("good-token", offline)).rejects.toBeInstanceOf(ServersError);
    await expect(hetznerCatalog("good-token", offline)).rejects.toThrow("Couldn't reach Hetzner");
  });
});

describe("DigitalOcean catalog", () => {
  it("lists available sizes in available regions, memory in GB, without GPU sizes", async () => {
    const { fetch } = fakeFetch(...fakeDigitalOcean());
    const catalog = await digitaloceanCatalog("good-token", fetch);
    expect(catalog.currency).toBe("USD");
    expect(catalog.locations.map((l) => l.id)).toEqual(["fra1", "nyc3"]);
    expect(catalog.locations[0]).toEqual({ id: "fra1", name: "Frankfurt 1", zone: "europe" });
    const big = offer(catalog, "s-4vcpu-8gb");
    expect(big).toMatchObject({ vcpus: 4, memoryGb: 8, diskGb: 160, architecture: "x86" });
    expect(big.prices).toEqual({ fra1: 48, nyc3: 48 });
    expect(catalog.offers.map((o) => o.id)).not.toContain("gpu-h100x1-80gb");
    expect(catalog.offers.map((o) => o.id)).not.toContain("s-old");
  });

  it("follows the next-page links", async () => {
    const { fetch, calls } = fakeFetch(...fakeDigitalOcean({ perPage: 1 }));
    const catalog = await digitaloceanCatalog("good-token", fetch);
    expect(catalog.offers.map((o) => o.id)).toContain("s-4vcpu-8gb");
    expect(calls.filter((c) => c.url.pathname === "/v2/sizes").length).toBeGreaterThan(1);
  });

  it("says plainly when the key is refused", async () => {
    const { fetch } = fakeFetch(...fakeDigitalOcean());
    await expect(digitaloceanCatalog("bad-token", fetch)).rejects.toThrow(
      "DigitalOcean didn't accept the saved key: save a new one on the Keys step.",
    );
  });

  it("treats a page without the expected lists as a problem, not an empty catalog", async () => {
    const { fetch } = fakeFetch(on("GET api.digitalocean.com/v2/regions", { json: {} }));
    await expect(digitaloceanCatalog("good-token", fetch)).rejects.toBeInstanceOf(ServersError);
  });
});

describe("recommend", () => {
  it("picks the cheapest server with at least 4 vCPU and 8 GB in the preferred zone and architecture", async () => {
    const catalog = await hetznerCatalog("good-token", fakeFetch(...fakeHetzner()).fetch);
    expect(recommend(catalog, { zone: "europe", architecture: "x86", role: "shared" })).toEqual({
      location: "fsn1",
      offer: "cx33",
    });
    expect(recommend(catalog, { zone: "europe", architecture: "arm", role: "shared" })).toEqual({
      location: "fsn1",
      offer: "cax21",
    });
  });

  it("falls back to another architecture, then another zone", async () => {
    const catalog = await hetznerCatalog("good-token", fakeFetch(...fakeHetzner()).fetch);
    // No ARM in the Americas: the cheapest x86 there.
    expect(recommend(catalog, { zone: "americas", architecture: "arm", role: "shared" })).toEqual({
      location: "ash",
      offer: "cpx31",
    });
    expect(
      recommend(catalog, { zone: "asia-pacific", architecture: "x86", role: "shared" }),
    ).toEqual({ location: "fsn1", offer: "cx33" });
  });

  it("asks less of a separate staging server", async () => {
    const catalog = await digitaloceanCatalog("good-token", fakeFetch(...fakeDigitalOcean()).fetch);
    expect(recommend(catalog, { zone: "europe", architecture: "x86", role: "staging" })).toEqual({
      location: "fra1",
      offer: "s-2vcpu-4gb",
    });
  });

  it("returns null when nothing is big enough", () => {
    const empty: ServerCatalog = {
      provider: "hetzner",
      currency: "EUR",
      locations: [],
      offers: [],
    };
    expect(recommend(empty, { zone: "europe", architecture: "x86", role: "shared" })).toBeNull();
  });
});
