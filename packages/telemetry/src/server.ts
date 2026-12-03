/**
 * Server-side telemetry (API + worker). All error reporting goes through here, never raw PostHog
 * calls (CLAUDE.md). Without a PostHog key (e.g. local development) it is a no-op.
 * Client-side telemetry arrives with the app in Phase 3.
 */
import { PostHog } from "posthog-node";

export interface TelemetryContext {
  appEnv: string;
  version: string;
  gitSha: string;
}

export interface ErrorContext {
  requestId?: string;
  userId?: string;
  [key: string]: unknown;
}

export interface ServerTelemetry {
  captureException(error: unknown, context?: ErrorContext): void;
  shutdown(): Promise<void>;
}

export function createServerTelemetry(options: {
  apiKey: string | undefined;
  host: string | undefined;
  context: TelemetryContext;
}): ServerTelemetry {
  if (!options.apiKey) {
    return { captureException: () => {}, shutdown: async () => {} };
  }
  const client = new PostHog(options.apiKey, options.host ? { host: options.host } : {});
  const base = {
    app_env: options.context.appEnv,
    app_version: options.context.version,
    git_sha: options.context.gitSha,
    platform: "server",
  };
  return {
    captureException(error, context = {}) {
      const { userId, ...rest } = context;
      client.captureException(error, {
        ...(userId ? { distinctId: userId } : {}),
        properties: { ...base, ...rest },
      });
    },
    shutdown: () => client.shutdown(),
  };
}
