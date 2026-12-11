/**
 * The desktop app's Tauri settings from chainsaw.config.ts (docs/adr/0034-desktop-tauri-shell.md).
 * tauri.conf.json holds what every app shares; this is merged over it at build time, then the
 * channel's own overlay (Mac App Store, Microsoft Store) on top.
 */

export const DESKTOP_CHANNELS = [
  "mac-direct",
  "mac-app-store",
  "windows-direct",
  "windows-store",
] as const;
export type DesktopChannel = (typeof DESKTOP_CHANNELS)[number];

export type Variant = "development" | "staging" | "production";

/** The parts of chainsaw.config.ts the desktop app needs. */
export interface DesktopAppConfig {
  name: string;
  scheme: string;
  bundleId: string;
  posthogRegion: "us" | "eu";
}

const SUFFIX: Record<Variant, { id: string; name: string; scheme: string }> = {
  development: { id: ".dev", name: " (Dev)", scheme: "-dev" },
  staging: { id: ".staging", name: " (Staging)", scheme: "-staging" },
  production: { id: "", name: "", scheme: "" },
};

export function desktopConfig(
  app: DesktopAppConfig,
  options: { variant: Variant; version: string; apiUrl: string },
) {
  const suffix = SUFFIX[options.variant];
  const productName = `${app.name}${suffix.name}`;
  const posthog = `https://${app.posthogRegion}.i.posthog.com https://${app.posthogRegion}-assets.i.posthog.com`;
  const csp = [
    "default-src 'self'",
    `connect-src 'self' ipc: http://ipc.localhost ${new URL(options.apiUrl).origin} ${posthog}`,
    "img-src 'self' data: blob: https:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `script-src 'self' ${posthog}`,
  ].join("; ");
  return {
    productName,
    version: options.version,
    identifier: `${app.bundleId}${suffix.id}`,
    app: {
      // Arrays replace rather than merge, so the whole window is given here.
      windows: [
        {
          label: "main",
          title: productName,
          width: 1100,
          height: 760,
          minWidth: 380,
          minHeight: 560,
        },
      ],
      security: { csp },
    },
    plugins: { "deep-link": { desktop: { schemes: [`${app.scheme}${suffix.scheme}`] } } },
  };
}

/** The store channels' extra config file in src-tauri/, or null for a direct download. */
export function channelOverlay(channel: DesktopChannel): string | null {
  if (channel === "mac-app-store") return "tauri.appstore.conf.json";
  if (channel === "windows-store") return "tauri.microsoftstore.conf.json";
  return null;
}

export function defaultChannel(platform: NodeJS.Platform): DesktopChannel {
  return platform === "darwin" ? "mac-direct" : "windows-direct";
}

export function isDesktopChannel(value: string): value is DesktopChannel {
  return (DESKTOP_CHANNELS as readonly string[]).includes(value);
}
