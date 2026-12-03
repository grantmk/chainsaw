import { posthogHostFor } from "@chainsaw/config";
import { createClientTelemetry } from "@chainsaw/telemetry/client";
import appConfig from "../../../../chainsaw.config.ts";
import { config } from "./config.ts";

/** The one telemetry instance for the app; never call PostHog directly (CLAUDE.md). */
export const telemetry = createClientTelemetry({
  apiKey: config.posthogKey,
  host: config.posthogHost ?? posthogHostFor(appConfig.posthogRegion),
  context: {
    appEnv: config.appEnv,
    appVersion: config.appVersion,
    gitSha: config.gitSha,
    channel: config.channel,
  },
});
