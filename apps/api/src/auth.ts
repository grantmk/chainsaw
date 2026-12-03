/**
 * Better Auth (docs/decisions/0004-auth-better-auth.md): email one-time codes, optional Apple and
 * Google sign-in, admin plugin (roles, ban, impersonate), and self-service account deletion
 * (required by both app stores). Users and sessions live in our own Postgres.
 */
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { expo } from "@better-auth/expo";
import { admin, emailOTP } from "better-auth/plugins";
import type { Env } from "@chainsaw/config";
import type { Db } from "@chainsaw/db";
import { schema } from "@chainsaw/db";

export type OtpPurpose = "sign-in" | "email-verification" | "forget-password" | "change-email";

export interface AuthDeps {
  db: Db;
  env: Pick<
    Env,
    | "API_URL"
    | "BETTER_AUTH_SECRET"
    | "WEB_ORIGINS"
    | "GOOGLE_CLIENT_ID"
    | "GOOGLE_CLIENT_SECRET"
    | "APPLE_CLIENT_ID"
    | "APPLE_CLIENT_SECRET"
  >;
  appName: string;
  /** Deep-link scheme of the native app, trusted for OAuth callbacks (e.g. "myapp"). */
  appScheme: string;
  /** Queues the one-time-code email; called by Better Auth. */
  sendOtpEmail(input: { email: string; otp: string; purpose: OtpPurpose }): Promise<void>;
}

/** Plugins are shared with `auth-schema.config.ts` so the generated tables always match. */
export function authPlugins(sendOtpEmail: AuthDeps["sendOtpEmail"]) {
  return [
    emailOTP({
      otpLength: 6,
      expiresIn: 10 * 60,
      async sendVerificationOTP({ email, otp, type }) {
        await sendOtpEmail({ email, otp, purpose: type });
      },
    }),
    admin(),
    // Native apps: accepts the app's scheme as an origin and returns session cookies to SecureStore.
    expo(),
  ];
}

export function authOptions(deps: AuthDeps) {
  const { env } = deps;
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
    trustedOrigins: [...env.WEB_ORIGINS, `${deps.appScheme}://`],
    database: drizzleAdapter(deps.db, { provider: "pg", schema, usePlural: true }),
    emailAndPassword: { enabled: false },
    socialProviders,
    user: { deleteUser: { enabled: true } },
    plugins: authPlugins(deps.sendOtpEmail),
  } satisfies BetterAuthOptions;
}

export function createAuth(deps: AuthDeps) {
  return betterAuth(authOptions(deps));
}

export type Auth = ReturnType<typeof createAuth>;
