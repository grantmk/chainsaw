/**
 * Drops and recreates everything in the development database, then re-applies migrations.
 * Run seed afterwards (`pnpm db:seed`). Refuses anything but APP_ENV=development on localhost.
 */
import pg from "pg";
import { runMigrations } from "./migrate.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
const host = new URL(url).hostname;
if (process.env.APP_ENV !== "development" || !["localhost", "127.0.0.1"].includes(host)) {
  console.error(
    `Refusing to reset: APP_ENV=${process.env.APP_ENV ?? "(unset)"}, host=${host}. Development on localhost only.`,
  );
  process.exit(1);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query(
  "drop schema if exists public cascade; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade; create schema public;",
);
await client.end();
await runMigrations(url);
console.log("Database reset and migrated. Run `pnpm db:seed` for sample data.");
