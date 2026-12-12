import { describe, expect, it } from "vitest";
import appConfig from "../../../chainsaw.config.ts";
import { appConfigSchema, type AppConfig } from "./app-config.ts";
import {
  deriveIdentity,
  identityInputsOf,
  placeholderProblems,
  placeholders,
  slugFor,
} from "./identity.ts";

const inputs = { name: "Acme Notes", org: "com.acme", domain: "acme.app" };

function realConfig(): AppConfig {
  return {
    ...appConfig,
    ...deriveIdentity(inputs),
    name: inputs.name,
    description: "Notes that sync everywhere.",
    servers: { staging: "s.acme.app", production: "s.acme.app" },
  };
}

describe("deriveIdentity", () => {
  it("derives every identifier from name, org and domain", () => {
    expect(deriveIdentity(inputs)).toEqual({
      slug: "acme-notes",
      scheme: "acmenotes",
      bundleId: "com.acme.acmenotes",
      androidPackage: "com.acme.acmenotes",
      windowsIdentity: "Acme.AcmeNotes",
      domains: {
        site: "acme.app",
        app: "app.acme.app",
        api: "api.acme.app",
        admin: "admin.acme.app",
        downloads: "downloads.acme.app",
        media: "media.acme.app",
        updates: "updates.acme.app",
      },
      emailFrom: "Acme Notes <hello@acme.app>",
    });
  });

  it("produces values the schema accepts, even from awkward names", () => {
    for (const name of ["Ça va ?", "42 Things", "X", "Über-App!!", "a".repeat(30)]) {
      const config = { ...realConfig(), ...deriveIdentity({ ...inputs, name }), name };
      const result = appConfigSchema.safeParse(config);
      expect(result.error?.issues ?? [], name).toEqual([]);
    }
  });

  it("slugs start with a letter and are at least 3 characters", () => {
    expect(slugFor("42 Things")).toBe("things");
    expect(slugFor("X")).toBe("x-app");
    expect(slugFor("!!!")).toBe("app");
  });

  it("round-trips the Details inputs from a saved config", () => {
    expect(identityInputsOf(realConfig())).toEqual(inputs);
  });
});

describe("schema rules from the Details step", () => {
  it("caps the name at 30 characters when a store is a destination", () => {
    const long = { ...realConfig(), name: "An App Name That Is Too Long For Stores" };
    expect(appConfigSchema.safeParse(long).error?.issues[0]?.path).toEqual(["name"]);
    expect(appConfigSchema.safeParse({ ...long, destinations: ["web"] }).success).toBe(true);
  });

  it("needs at least one destination, without duplicates", () => {
    expect(appConfigSchema.safeParse({ ...realConfig(), destinations: [] }).success).toBe(false);
    const twice = { ...realConfig(), destinations: ["web", "web"] };
    expect(appConfigSchema.safeParse(twice).success).toBe(false);
  });

  it("limits the description to 80 characters", () => {
    const config = { ...realConfig(), description: "x".repeat(81) };
    expect(appConfigSchema.safeParse(config).success).toBe(false);
  });
});

describe("schema rules from the Servers step", () => {
  const shared = {
    ...realConfig(),
    hosting: { provider: "hetzner", location: "fsn1", production: "cx33" },
  };

  it("takes a provider, a location and a size, with staging on the same server", () => {
    expect(appConfigSchema.safeParse(shared).success).toBe(true);
    expect(appConfigSchema.safeParse(realConfig()).success).toBe(true);
    const other = { ...shared, hosting: { ...shared.hosting, provider: "linode" } };
    expect(appConfigSchema.safeParse(other).success).toBe(false);
  });

  it("keeps the hostnames in step with one shared server or a separate staging server", () => {
    const split = {
      ...realConfig(),
      hosting: { ...shared.hosting, staging: "cx23" },
      servers: { staging: "staging-server.acme.app", production: "server.acme.app" },
    };
    expect(appConfigSchema.safeParse(split).success).toBe(true);
    const sharedButTwoHosts = { ...shared, servers: split.servers };
    expect(appConfigSchema.safeParse(sharedButTwoHosts).error?.issues[0]?.path).toEqual([
      "servers",
    ]);
    const splitButOneHost = { ...split, servers: shared.servers };
    expect(appConfigSchema.safeParse(splitButOneHost).success).toBe(false);
  });
});

describe("placeholders", () => {
  it("flags the template's example values", () => {
    const fields = placeholders(appConfig).map((p) => p.field);
    expect(fields).toEqual(
      expect.arrayContaining(["domains", "servers", "bundleId", "name", "description"]),
    );
    expect(placeholderProblems(appConfig).join("\n")).toMatch(/example\.com/);
  });

  it("passes a real config", () => {
    expect(placeholderProblems(realConfig())).toEqual([]);
  });
});
