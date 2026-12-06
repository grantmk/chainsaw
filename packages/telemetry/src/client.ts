/**
 * App-side telemetry (iOS, Android, web, desktop webview). All analytics and error reporting goes
 * through here, never raw PostHog calls (CLAUDE.md). Without a PostHog key it is a no-op.
 */
import PostHog from "posthog-react-native";
import { Platform } from "react-native";
import type { AnalyticsEventName, AnalyticsEvents } from "./events.ts";

export interface ClientTelemetryContext {
  appEnv: string;
  appVersion: string;
  gitSha: string;
  channel: string;
}

export interface ClientTelemetry {
  identify(userId: string): void;
  reset(): void;
  capture<E extends AnalyticsEventName>(event: E, properties: AnalyticsEvents[E]): void;
  captureException(error: unknown, context?: Record<string, string | number | boolean>): void;
}

export function createClientTelemetry(options: {
  apiKey: string | undefined;
  host: string | undefined;
  context: ClientTelemetryContext;
}): ClientTelemetry {
  if (!options.apiKey) {
    return { identify() {}, reset() {}, capture() {}, captureException() {} };
  }
  const posthog = new PostHog(options.apiKey, options.host ? { host: options.host } : {});
  const base = {
    app_env: options.context.appEnv,
    app_version: options.context.appVersion,
    git_sha: options.context.gitSha,
    distribution_channel: options.context.channel,
    platform: Platform.OS,
  };
  void posthog.register(base);
  return {
    identify: (userId) => {
      posthog.identify(userId);
    },
    reset: () => {
      posthog.reset();
    },
    capture: (event, properties) => {
      posthog.capture(event, { ...properties });
    },
    captureException: (error, context = {}) => {
      posthog.captureException(error, { ...base, ...context });
    },
  };
}
