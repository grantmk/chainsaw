import { describe, expect, it } from "vitest";
import { channelOverlay, defaultChannel, desktopConfig, DESKTOP_CHANNELS } from "./config.ts";

const app = {
  name: "Notes",
  scheme: "notes",
  bundleId: "com.acme.notes",
  domains: { api: "api.acme.com" },
  posthogRegion: "eu" as const,
};

describe("desktopConfig", () => {
  it("takes the name, identifier, scheme and version from the app's config", () => {
    const c = desktopConfig(app, {
      variant: "production",
      version: "1.4.0",
      apiUrl: "https://api.acme.com",
    });
    expect(c).toMatchObject({
      productName: "Notes",
      version: "1.4.0",
      identifier: "com.acme.notes",
      plugins: { "deep-link": { desktop: { schemes: ["notes"] } } },
    });
    expect(c.app.windows[0]?.title).toBe("Notes");
  });

  it("gives staging and development builds their own identifier and name", () => {
    const staging = desktopConfig(app, {
      variant: "staging",
      version: "1.0.0",
      apiUrl: "https://api.staging.acme.com",
    });
    expect(staging.identifier).toBe("com.acme.notes.staging");
    expect(staging.productName).toBe("Notes (Staging)");
    expect(staging.plugins["deep-link"].desktop.schemes).toEqual(["notes-staging"]);
  });

  it("lets the web build reach only its own API and PostHog", () => {
    const c = desktopConfig(app, {
      variant: "production",
      version: "1.0.0",
      apiUrl: "https://api.acme.com",
    });
    expect(c.app.security.csp).toContain("connect-src 'self' ipc: http://ipc.localhost");
    expect(c.app.security.csp).toContain("https://api.acme.com");
    expect(c.app.security.csp).toContain("https://eu.i.posthog.com");
    expect(c.app.security.csp).not.toContain("api.staging");
  });
});

describe("channels", () => {
  it("has the four desktop channels, each with its overlay", () => {
    expect(DESKTOP_CHANNELS).toEqual([
      "mac-direct",
      "mac-app-store",
      "windows-direct",
      "windows-store",
    ]);
    expect(channelOverlay("mac-app-store")).toBe("tauri.appstore.conf.json");
    expect(channelOverlay("windows-store")).toBe("tauri.microsoftstore.conf.json");
    expect(channelOverlay("mac-direct")).toBeNull();
  });

  it("defaults to this machine's direct build", () => {
    expect(defaultChannel("darwin")).toBe("mac-direct");
    expect(defaultChannel("win32")).toBe("windows-direct");
  });
});
