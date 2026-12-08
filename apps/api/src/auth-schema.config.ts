/**
 * Used only by `pnpm auth:schema` (Better Auth's CLI) to generate packages/db/src/schema/auth.ts.
 * Built from the real authOptions() so the generated tables always match production.
 * Re-run it whenever auth options or plugins change, then `pnpm --filter @chainsaw/db db:generate:chainsaw` (auth tables are chainsaw's, docs/adr/0031).
 */
import { betterAuth } from "better-auth";
import { drizzle } from "drizzle-orm/node-postgres";
import { authOptions } from "./auth.ts";

export const auth = betterAuth(
  authOptions({
    db: drizzle.mock(),
    env: {
      API_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: "schema-generation-only-secret-000000",
      WEB_ORIGINS: [],
      CLIENT_IP_HEADER: "x-forwarded-for",
      AUTH_RATE_LIMIT: "on",
      GOOGLE_CLIENT_ID: undefined,
      GOOGLE_CLIENT_SECRET: undefined,
      APPLE_CLIENT_ID: undefined,
      APPLE_CLIENT_SECRET: undefined,
    },
    appName: "schema",
    appScheme: "schema",
    sendOtpEmail: async () => {},
  }),
);
