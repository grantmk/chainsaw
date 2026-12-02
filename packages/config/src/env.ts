import { z } from "zod";

/**
 * Runtime environment variables for server processes (API, worker).
 * Every key must also appear in `.env.example`. The process refuses to start with invalid config
 * and names every bad key (docs/DEBUGGING.md: "fail loudly at startup").
 */

export const appEnvSchema = z.enum(["development", "staging", "production"]);
export type AppEnv = z.infer<typeof appEnvSchema>;

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === "" ? undefined : v));

export const envSchema = z
  .object({
    APP_ENV: appEnvSchema,
    APP_VERSION: z.string().min(1).default("0.0.0-dev"),
    GIT_SHA: z.string().min(1).default("dev"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\/.+/, "must be a postgres:// connection string"),
    SMTP_URL: optionalString.pipe(
      z
        .string()
        .regex(/^smtps?:\/\/.+/)
        .optional(),
    ),
    POSTHOG_KEY: optionalString,
    POSTHOG_HOST: optionalString.pipe(z.url().optional()),
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== "development" && !env.POSTHOG_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["POSTHOG_KEY"],
        message: `is required when APP_ENV=${env.APP_ENV}`,
      });
    }
    if (env.APP_ENV !== "development" && env.SMTP_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_URL"],
        message: "is for local Mailpit only; staging/production send through SES",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
  }
}

/** Parses and validates environment variables. Throws EnvError listing every invalid key. */
export function parseEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`),
    );
  }
  return result.data;
}
