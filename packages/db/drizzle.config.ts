import { defineConfig } from "drizzle-kit";

// chainsaw's own tables (template-owned): `pnpm --filter @chainsaw/db db:generate:chainsaw`.
// An app's tables use drizzle.app.config.ts (docs/adr/0031).

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema/index.ts",
  out: "./migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/app",
  },
});
