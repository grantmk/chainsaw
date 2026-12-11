import { describe, expect, it } from "vitest";
import type { AppConfig } from "./app-config.ts";
import { appLinks } from "./links.ts";

const base: AppConfig = {
  name: "Notes",
  description: "Quick notes.",
  destinations: [
    "ios",
    "android",
    "macAppStore",
    "macDirect",
    "microsoftStore",
    "windowsDirect",
    "web",
  ],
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
  posthogRegion: "eu",
  brand: { primary: "#4F46E5", background: "#FFFFFF" },
  servers: { staging: "s.acme.com", production: "s.acme.com" },
};

describe("appLinks", () => {
  it("links every destination, in a fixed order", () => {
    const links = appLinks({
      ...base,
      storeIds: { appStore: "123456789", macAppStore: "987654321", microsoftStore: "9NBLGGH4NNS1" },
    });
    expect(links.map((l) => [l.destination, l.url])).toEqual([
      ["ios", "https://apps.apple.com/app/id123456789"],
      ["android", "https://play.google.com/store/apps/details?id=com.acme.notes"],
      ["macAppStore", "https://apps.apple.com/app/id987654321"],
      ["microsoftStore", "https://apps.microsoft.com/detail/9NBLGGH4NNS1"],
      ["macDirect", "https://acme.com/download/#mac"],
      ["windowsDirect", "https://acme.com/download/#windows"],
      ["web", "https://app.acme.com"],
    ]);
    expect(links[0]?.label).toBe("Download on the App Store");
  });

  it("shows a store without a listing ID yet as coming soon", () => {
    const links = appLinks(base);
    expect(links.find((l) => l.destination === "ios")?.url).toBeNull();
    expect(links.find((l) => l.destination === "microsoftStore")?.url).toBeNull();
    expect(links.find((l) => l.destination === "android")?.url).not.toBeNull();
  });

  it("leaves out what isn't a destination", () => {
    const links = appLinks({ ...base, destinations: ["web", "android"] });
    expect(links.map((l) => l.destination)).toEqual(["android", "web"]);
  });
});
