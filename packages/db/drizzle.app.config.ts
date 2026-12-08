import { defineConfig } from "drizzle-kit";

// The app's tables and migrations, kept apart from chainsaw's (drizzle.config.ts) so template
// updates never collide with them (docs/adr/0031). `pnpm --filter @chainsaw/db db:generate`.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/app-schema/index.ts",
  out: "./app-migrations",
  migrations: { table: "__drizzle_app_migrations", schema: "drizzle" },
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/app",
  },
});
