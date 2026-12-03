import { pino, type Logger } from "pino";
import type { Env } from "@chainsaw/config";

export type { Logger };

/** Structured JSON logs; pretty-printed in development (docs/DEBUGGING.md). Secrets are redacted. */
export function createLogger(
  env: Pick<Env, "APP_ENV" | "LOG_LEVEL" | "APP_VERSION" | "GIT_SHA">,
): Logger {
  return pino({
    level: env.LOG_LEVEL,
    base: { appEnv: env.APP_ENV, version: env.APP_VERSION, gitSha: env.GIT_SHA },
    redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
    ...(env.APP_ENV === "development"
      ? {
          transport: {
            target: "pino-pretty",
            options: {
              colorize: true,
              translateTime: "HH:MM:ss",
              ignore: "pid,hostname,appEnv,version,gitSha",
            },
          },
        }
      : {}),
  });
}
