/**
 * Used only by `pnpm auth:schema` (Better Auth's CLI) to generate packages/db/src/schema/auth.ts.
 * Re-run it whenever auth plugins change, then `pnpm --filter @chainsaw/db db:generate`.
 */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/node-postgres";
import { authPlugins } from "./auth.ts";

export const auth = betterAuth({
  database: drizzleAdapter(drizzle.mock(), { provider: "pg", usePlural: true }),
  emailAndPassword: { enabled: false },
  user: { deleteUser: { enabled: true } },
  plugins: authPlugins(async () => {}),
});
