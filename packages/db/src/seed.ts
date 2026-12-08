/**
 * Synthetic development data (never real user data; docs/ENVIRONMENTS.md). Idempotent.
 * Run: pnpm --filter @chainsaw/db db:seed
 */
import { sql } from "drizzle-orm";
import { createDatabase } from "./client.ts";
import { users } from "./schema/auth.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
if (process.env.APP_ENV === "production") {
  console.error("Refusing to seed production.");
  process.exit(1);
}

const seedUsers = [
  {
    id: "seed-admin",
    name: "Ada Admin",
    email: "admin@example.com",
    role: "admin",
    emailVerified: true,
  },
  {
    id: "seed-user",
    name: "Sam User",
    email: "user@example.com",
    role: "user",
    emailVerified: true,
  },
  {
    id: "seed-new",
    name: "Nina New",
    email: "new@example.com",
    role: "user",
    emailVerified: false,
  },
  {
    id: "seed-banned",
    name: "Bo Banned",
    email: "banned@example.com",
    role: "user",
    emailVerified: true,
    banned: true,
    banReason: "Seeded edge case",
  },
];

const { db, close } = createDatabase(url);
await db
  .insert(users)
  .values(seedUsers)
  .onConflictDoUpdate({
    target: users.id,
    set: { name: sql`excluded.name`, role: sql`excluded.role` },
  });
await close();
console.log(`Seeded ${seedUsers.length} users (sign in with their email + the code from Mailpit).`);
