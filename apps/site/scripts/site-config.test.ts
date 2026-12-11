import { describe, expect, it } from "vitest";
import { siteConfig } from "./site-config.ts";

const app = {
  name: "Notes",
  description: "Quick notes.",
  destinations: ["ios", "android", "macDirect", "windowsDirect", "web"] as const,
  slug: "notes",
  scheme: "notes",
  bundleId: "com.acme.notes",
  androidPackage: "com.acme.notes",
  windowsIdentity: "Acme.Notes",
  domains: {
    site: "acme.com",
    app: "app.acme.com",
    api: "api.acme.com",
    admin: "admin.acme.com",
    downloads: "downloads.acme.com",
    media: "media.acme.com",
    updates: "updates.acme.com",
  },
  emailFrom: "Notes <hi@acme.com>",
  posthogRegion: "eu" as const,
  brand: { primary: "#4F46E5", background: "#FFFFFF" },
  servers: { staging: "s.acme.com", production: "s.acme.com" },
};

describe("siteConfig", () => {
  it("carries the app's name, colours and links for the theme", () => {
    const c = siteConfig({ ...app, destinations: [...app.destinations] });
    expect(c).toMatchObject({
      name: "Notes",
      description: "Quick notes.",
      brand: { primary: "#4F46E5", background: "#FFFFFF" },
    });
    expect(c.links.map((l) => l.destination)).toEqual([
      "ios",
      "android",
      "macDirect",
      "windowsDirect",
      "web",
    ]);
  });

  it("points the download page at the direct channels' update feeds", () => {
    const c = siteConfig({ ...app, destinations: [...app.destinations] });
    expect(c.downloads).toEqual({
      mac: {
        feed: "https://downloads.acme.com/updates/mac-direct/latest.json",
        file: "https://downloads.acme.com/mac/{version}/Notes_{version}_universal.dmg",
      },
      windows: {
        feed: "https://downloads.acme.com/updates/windows-direct/latest.json",
        file: null,
      },
    });
  });

  it("leaves out a direct download that isn't a destination", () => {
    const c = siteConfig({ ...app, destinations: ["web"] });
    expect(c.downloads).toEqual({ mac: null, windows: null });
  });
});
