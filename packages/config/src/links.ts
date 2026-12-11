import type { AppConfig, Destination } from "./app-config.ts";

export interface AppLink {
  destination: Destination;
  /** Button text, in the stores' own wording. */
  label: string;
  /** Where it goes, or null while the store listing doesn't exist yet ("coming soon"). */
  url: string | null;
}

const ORDER: readonly Destination[] = [
  "ios",
  "android",
  "macAppStore",
  "microsoftStore",
  "macDirect",
  "windowsDirect",
  "web",
];

/**
 * Every place people can get the app, for the marketing site's links (docs/adr/0035). Only the
 * app's destinations; direct downloads go to the site's /download page, which finds the newest
 * installer from the update feeds.
 */
export function appLinks(config: AppConfig): AppLink[] {
  const ids = config.storeIds ?? {};
  const site = `https://${config.domains.site}`;
  const all: Record<Destination, AppLink> = {
    ios: {
      destination: "ios",
      label: "Download on the App Store",
      url: ids.appStore ? `https://apps.apple.com/app/id${ids.appStore}` : null,
    },
    android: {
      destination: "android",
      label: "Get it on Google Play",
      url: `https://play.google.com/store/apps/details?id=${config.androidPackage}`,
    },
    macAppStore: {
      destination: "macAppStore",
      label: "Download on the Mac App Store",
      url: ids.macAppStore ? `https://apps.apple.com/app/id${ids.macAppStore}` : null,
    },
    microsoftStore: {
      destination: "microsoftStore",
      label: "Get it from Microsoft",
      url: ids.microsoftStore ? `https://apps.microsoft.com/detail/${ids.microsoftStore}` : null,
    },
    macDirect: {
      destination: "macDirect",
      label: "Download for Mac",
      url: `${site}/download/#mac`,
    },
    windowsDirect: {
      destination: "windowsDirect",
      label: "Download for Windows",
      url: `${site}/download/#windows`,
    },
    web: {
      destination: "web",
      label: "Open in your browser",
      url: `https://${config.domains.app}`,
    },
  };
  return ORDER.filter((d) => config.destinations.includes(d)).map((d) => all[d]);
}
