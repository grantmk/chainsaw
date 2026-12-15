/**
 * Expo config generated from chainsaw.config.ts (app identity lives there, never here).
 * APP_VARIANT picks the installable variant: development (.dev), staging (.staging) or production,
 * so all three can sit side by side on one device (docs/ENVIRONMENTS.md).
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import appConfig from "../../chainsaw.config.ts";

type Variant = "development" | "staging" | "production";
const variant = (process.env.APP_VARIANT ?? "development") as Variant;
const suffix = { development: ".dev", staging: ".staging", production: "" }[variant];
const nameSuffix = { development: " (Dev)", staging: " (Staging)", production: "" }[variant];
// The Look step's picture (docs/adr/0045) makes images/icon.png; until then iOS shows the template's
// layered Icon Composer icon.
const ownIcon = (projectRoot: string) =>
  ["icon.svg", "icon.png"].some((name) => existsSync(join(projectRoot, "assets/brand", name)));

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => ({
  ...config,
  name: `${appConfig.name}${nameSuffix}`,
  slug: appConfig.slug,
  scheme: appConfig.scheme,
  version: process.env.APP_VERSION ?? "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: `${appConfig.bundleId}${suffix}`,
    icon: ownIcon(projectRoot) ? "./assets/images/icon.png" : "./assets/expo.icon",
    supportsTablet: true,
  },
  android: {
    package: `${appConfig.androidPackage}${suffix}`,
    adaptiveIcon: {
      backgroundColor: appConfig.brand.background,
      foregroundImage: "./assets/images/android-icon-foreground.png",
      backgroundImage: "./assets/images/android-icon-background.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
  },
  web: {
    // Static single-page app, served from an nginx image (docs/adr/0022-kamal-deploys.md).
    output: "single",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    "expo-secure-store",
    "expo-localization",
    [
      "expo-splash-screen",
      {
        backgroundColor: appConfig.brand.primary,
        image: "./assets/images/splash-icon.png",
        imageWidth: 76,
      },
    ],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
  // Read at runtime through src/lib/config.ts. Build-time values for now; web moves to a
  // per-environment /config.json in Phase 6b ("build once, promote the same artifact").
  extra: {
    appEnv: process.env.APP_ENV ?? "development",
    apiUrl: process.env.API_URL ?? "http://localhost:3000",
    gitSha: process.env.GIT_SHA ?? "dev",
    channel: process.env.DISTRIBUTION_CHANNEL ?? "development",
    posthogKey: process.env.POSTHOG_KEY ?? "",
    posthogHost: process.env.POSTHOG_HOST ?? "",
  },
});
