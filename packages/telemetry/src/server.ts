/**
 * Server-side telemetry (API + worker). All error reporting goes through here, never raw PostHog
 * calls (CLAUDE.md). Without a PostHog key (e.g. local development) it is a no-op.
 */
import { PostHog } from "posthog-node";

/**
 * Removes values that must never reach logs or telemetry. Drizzle query errors embed the SQL
 * parameters (often emails) in their message: `Failed query: ...\nparams: a@b.com`.
 */
export function scrubError(error: unknown): unknown {
  if (!(error instanceof Error) || !error.message.includes("\nparams:")) return error;
  const scrubbed = new Error(error.message.replace(/\nparams:[\s\S]*$/, "\nparams: [redacted]"));
  scrubbed.name = error.name;
  if (error.stack) {
    const frames = error.stack.split("\n").filter((line) => line.trimStart().startsWith("at "));
    scrubbed.stack = [`${scrubbed.name}: ${scrubbed.message}`, ...frames].join("\n");
  }
  if ("cause" in error) scrubbed.cause = error.cause;
  return scrubbed;
}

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
      client.captureException(scrubError(error), {
        ...(userId ? { distinctId: userId } : {}),
        properties: { ...base, ...rest },
      });
    },
    shutdown: () => client.shutdown(),
  };
}
