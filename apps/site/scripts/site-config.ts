/**
 * What the WordPress theme and plugin need from chainsaw.config.ts (docs/adr/0035): written to
 * mu-plugins/chainsaw-site/site-config.json, which the plugin reads. Never hand-edit that file.
 */
import { appLinks, type AppConfig, type AppLink } from "@chainsaw/config";

export interface SiteConfig {
  name: string;
  description: string;
  brand: AppConfig["brand"];
  links: AppLink[];
  /**
   * The /download page: each direct build's update feed (its version is the newest), and the
   * installer's address with {version} in it, or null to use the feed's own Windows installer URL.
   */
  downloads: {
    mac: { feed: string; file: string | null } | null;
    windows: { feed: string; file: string | null } | null;
  };
  posthog: { host: string };
}

export function siteConfig(config: AppConfig): SiteConfig {
  const base = `https://${config.domains.downloads}`;
  const has = (d: AppConfig["destinations"][number]) => config.destinations.includes(d);
  // The Mac feed points at the updater's .app.tar.gz; people want the .dmg next to it (docs/adr/0010).
  const dmg = `${config.name.replace(/\s+/g, "-")}_{version}_universal.dmg`;
  return {
    name: config.name,
    description: config.description,
    brand: config.brand,
    links: appLinks(config),
    downloads: {
      mac: has("macDirect")
        ? { feed: `${base}/updates/mac-direct/latest.json`, file: `${base}/mac/{version}/${dmg}` }
        : null,
      windows: has("windowsDirect")
        ? { feed: `${base}/updates/windows-direct/latest.json`, file: null }
        : null,
    },
    posthog: { host: `https://${config.posthogRegion}.i.posthog.com` },
  };
}
