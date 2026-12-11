/**
 * Better Auth (docs/adr/0004-auth-better-auth.md): email one-time codes, optional Apple and
 * Google sign-in, admin plugin (roles, ban, impersonate), and self-service account deletion
 * (required by both app stores). Users and sessions live in our own Postgres.
 */
import { expo } from "@better-auth/expo";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createAuthMiddleware } from "better-auth/api";
import { admin, bearer, emailOTP } from "better-auth/plugins";
import { like, sql } from "drizzle-orm";
import type { Env } from "@chainsaw/config";
import type { Db } from "@chainsaw/db";
import { schema } from "@chainsaw/db";
import { DESKTOP_ORIGINS } from "./desktop-origins.ts";
import { currentRequestId } from "./request-context.ts";

export type OtpPurpose = "sign-in" | "email-verification" | "forget-password" | "change-email";

export interface AuthDeps {
  db: Db;
  env: Pick<
    Env,
    | "API_URL"
    | "BETTER_AUTH_SECRET"
    | "WEB_ORIGINS"
    | "CLIENT_IP_HEADER"
    | "AUTH_RATE_LIMIT"
    | "GOOGLE_CLIENT_ID"
    | "GOOGLE_CLIENT_SECRET"
    | "APPLE_CLIENT_ID"
    | "APPLE_CLIENT_SECRET"
  >;
  appName: string;
  /** Deep-link scheme of the native app, trusted for OAuth callbacks (e.g. "myapp"). */
  appScheme: string;
  /** Queues the one-time-code email; called by Better Auth. */
  sendOtpEmail: (input: { email: string; otp: string; purpose: OtpPurpose }) => Promise<void>;
}

export function authPlugins(sendOtpEmail: AuthDeps["sendOtpEmail"]) {
  return [
    emailOTP({
      otpLength: 6,
      expiresIn: 10 * 60,
      storeOTP: "hashed",
      async sendVerificationOTP({ email, otp, type }) {
        await sendOtpEmail({ email, otp, purpose: type });
      },
    }),
    admin(),
    // Desktop apps (Tauri): a bearer token, since their origin is another site and gets no cookie.
    bearer(),
    // Native apps: accepts the app's scheme as an origin and returns session cookies to SecureStore.
    expo(),
  ];
}

export function authOptions(deps: AuthDeps) {
  const { env, db } = deps;
  const socialProviders: NonNullable<BetterAuthOptions["socialProviders"]> = {};
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    };
  }
  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
    socialProviders.apple = {
      clientId: env.APPLE_CLIENT_ID,
      clientSecret: env.APPLE_CLIENT_SECRET,
    };
  }

  return {
    appName: deps.appName,
    baseURL: env.API_URL,
    basePath: "/v1/auth",
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [...env.WEB_ORIGINS, ...DESKTOP_ORIGINS, `${deps.appScheme}://`],
    database: drizzleAdapter(db, { provider: "pg", schema, usePlural: true }),
    emailAndPassword: { enabled: false },
    socialProviders,
    // Explicit (Better Auth alone only enables it when NODE_ENV=production), per real client IP, shared
    // across API instances via the database. Code requests: 3/min per IP (plugin default).
    rateLimit: {
      enabled: env.AUTH_RATE_LIMIT === "on",
      storage: "database" as const,
      window: 60,
      max: 100,
    },
    advanced: { ipAddress: { ipAddressHeaders: [env.CLIENT_IP_HEADER] } },
    user: {
      deleteUser: {
        enabled: true,
        // App-store rule: deleting the account deletes the user's data. Sessions and accounts
        // cascade; these hold the email address outside the users table.
        afterDelete: async (user: { email: string }) => {
          const email = user.email.toLowerCase();
          await db.delete(schema.emailLog).where(sql`lower(${schema.emailLog.to}) = ${email}`);
          await db
            .delete(schema.verifications)
            .where(like(schema.verifications.identifier, `%${email}%`));
          const jobs = await db.execute<{ exists: boolean }>(
            sql`select to_regclass('pgboss.job') is not null as exists`,
          );
          if (jobs.rows[0]?.exists) {
            await db.execute(sql`delete from pgboss.job where lower(data->>'to') = ${email}`);
          }
        },
      },
    },
    hooks: {
      // Every admin action (ban, impersonate, set role, …) is written to audit_log.
      after: createAuthMiddleware(async (ctx) => {
        if (!ctx.path.startsWith("/admin/")) return;
        const actor = ctx.context.session?.user.id ?? null;
        const body = (ctx.body ?? {}) as Record<string, unknown>;
        await db.insert(schema.auditLog).values({
          actorUserId: actor,
          action: `admin.${ctx.path.slice("/admin/".length)}`,
          targetType: "user",
          targetId: typeof body.userId === "string" ? body.userId : null,
          requestId: currentRequestId() ?? null,
          metadata: { path: ctx.path },
        });
      }),
    },
    plugins: authPlugins(deps.sendOtpEmail),
  } satisfies BetterAuthOptions;
}

export function createAuth(deps: AuthDeps) {
  return betterAuth(authOptions(deps));
}

export type Auth = ReturnType<typeof createAuth>;
