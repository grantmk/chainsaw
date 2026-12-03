import { pino, stdSerializers, type DestinationStream, type Logger } from "pino";
import type { Env } from "@chainsaw/config";
import { scrubError } from "@chainsaw/telemetry/server";

export type { Logger };

/** Request fields we log: no query string (tokens, OAuth codes), no parsed query/params objects. */
export function serializeRequest(req: {
  id?: unknown;
  method?: string;
  url?: string;
  headers?: unknown;
}) {
  return { id: req.id, method: req.method, url: req.url?.split("?")[0], headers: req.headers };
}

/**
 * Structured JSON logs; pretty-printed in development (docs/DEBUGGING.md). Never logged: auth
 * headers, cookies, redirect targets (the Expo auth plugin puts the session cookie in `Location`),
 * query strings (OAuth codes, tokens) and SQL parameters inside database errors.
 */
export function createLogger(
  env: Pick<Env, "APP_ENV" | "LOG_LEVEL" | "APP_VERSION" | "GIT_SHA">,
  destination?: DestinationStream,
): Logger {
  const options = {
    level: env.LOG_LEVEL,
    base: { appEnv: env.APP_ENV, version: env.APP_VERSION, gitSha: env.GIT_SHA },
    redact: [
      "req.headers.authorization",
      "req.headers.cookie",
      'res.headers["set-cookie"]',
      "res.headers.location",
    ],
    serializers: {
      err: (err: Error) => stdSerializers.err(scrubError(err) as Error),
      req: serializeRequest,
    },
  };
  if (destination) return pino(options, destination);
  if (env.APP_ENV === "development") {
    return pino({
      ...options,
      transport: {
        target: "pino-pretty",
        options: {
          colorize: true,
          translateTime: "HH:MM:ss",
          ignore: "pid,hostname,appEnv,version,gitSha",
        },
      },
    });
  }
  return pino(options);
}
