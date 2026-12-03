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
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\/.+/, "must be a postgres:// connection string"),
    SMTP_URL: optionalString.pipe(
      z
        .string()
        .regex(/^smtps?:\/\/.+/)
        .optional(),
    ),
    /** Public base URL of this API, e.g. http://localhost:3000 or https://api.example.com */
    API_URL: z.url(),
    /** Comma-separated origins allowed to call the API with cookies (web app, admin). */
    WEB_ORIGINS: z
      .string()
      .default("")
      .transform((v) =>
        v
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z
            .url()
            .refine(
              (u) => new URL(u).origin === u,
              "must be a bare origin like https://app.example.com (no path or trailing slash)",
            ),
        ),
      ),
    /** Better Auth signing secret: at least 32 random characters. */
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, "must be at least 32 characters")
      .refine(
        (v) => !v.startsWith("change-me"),
        "is still the .env.example placeholder; generate one",
      ),
    /**
     * Header holding the real client IP, used for rate limiting. Defaults: x-forwarded-for in
     * development, cf-connecting-ip (Cloudflare) elsewhere. The origin must only accept traffic
     * from that proxy, or clients could spoof the header.
     */
    CLIENT_IP_HEADER: optionalString,
    /**
     * Rate-limit auth endpoints (sign-in codes etc.). Defaults: off in development (locally every
     * request shares one IP bucket, so it only gets in the way), on everywhere else.
     */
    AUTH_RATE_LIMIT: optionalString.pipe(z.enum(["on", "off"]).optional()),
    POSTHOG_KEY: optionalString,
    POSTHOG_HOST: optionalString.pipe(z.url().optional()),
    /** AWS region for SES (staging/production). Credentials come from the standard AWS_* vars. */
    SES_REGION: optionalString,
    /** SNS topic ARN for SES bounces/complaints; the webhook is disabled when unset. */
    SES_SNS_TOPIC_ARN: optionalString,
    /** Staging only: comma-separated addresses or @domains allowed to receive email. */
    EMAIL_ALLOWLIST: z
      .string()
      .default("")
      .transform((v) =>
        v
          .split(",")
          .map((o) => o.trim().toLowerCase())
          .filter(Boolean),
      ),
    /** Apps older than this (semver, from x-app-version) get HTTP 426 and a "please update" screen. */
    MIN_APP_VERSION: optionalString.pipe(
      z
        .string()
        .regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/, "must be a semver version like 1.4.0")
        .optional(),
    ),
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    APPLE_CLIENT_ID: optionalString,
    APPLE_CLIENT_SECRET: optionalString,
  })
  .superRefine((env, ctx) => {
    if (env.APP_ENV !== "development" && !env.POSTHOG_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["POSTHOG_KEY"],
        message: `is required when APP_ENV=${env.APP_ENV}`,
      });
    }
    if (env.APP_ENV === "development" && !env.SMTP_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_URL"],
        message: "is required in development (local Mailpit: smtp://localhost:1025)",
      });
    }
    if (env.APP_ENV !== "development" && !env.SES_REGION) {
      ctx.addIssue({
        code: "custom",
        path: ["SES_REGION"],
        message: `is required when APP_ENV=${env.APP_ENV}`,
      });
    }
    if (env.APP_ENV !== "development" && !env.API_URL.startsWith("https://")) {
      ctx.addIssue({
        code: "custom",
        path: ["API_URL"],
        message: "must use https outside development",
      });
    }
    if (env.APP_ENV === "production" && !env.SES_SNS_TOPIC_ARN) {
      ctx.addIssue({
        code: "custom",
        path: ["SES_SNS_TOPIC_ARN"],
        message: "is required in production, or bounces and complaints are never suppressed",
      });
    }
    if (env.APP_ENV === "staging" && env.EMAIL_ALLOWLIST.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_ALLOWLIST"],
        message: "is required in staging so real people are never emailed",
      });
    }
    for (const provider of ["GOOGLE", "APPLE"] as const) {
      if (Boolean(env[`${provider}_CLIENT_ID`]) !== Boolean(env[`${provider}_CLIENT_SECRET`])) {
        ctx.addIssue({
          code: "custom",
          path: [`${provider}_CLIENT_SECRET`],
          message: `${provider}_CLIENT_ID and ${provider}_CLIENT_SECRET must be set together`,
        });
      }
    }
    if (env.APP_ENV !== "development" && env.SMTP_URL) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_URL"],
        message: "is for local Mailpit only; staging/production send through SES",
      });
    }
  })
  .transform((env) => ({
    ...env,
    CLIENT_IP_HEADER:
      env.CLIENT_IP_HEADER ??
      (env.APP_ENV === "development" ? "x-forwarded-for" : "cf-connecting-ip"),
    AUTH_RATE_LIMIT: env.AUTH_RATE_LIMIT ?? (env.APP_ENV === "development" ? "off" : "on"),
  }));

export type Env = z.infer<typeof envSchema>;

export class EnvError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid environment configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "EnvError";
    this.problems = problems;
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
