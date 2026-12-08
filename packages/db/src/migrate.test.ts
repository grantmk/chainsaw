import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "./client.ts";
import { migrationsFolder, runMigrations } from "./migrate.ts";
import { startTestDatabase, type TestDatabase } from "./testing.ts";

let testDb: TestDatabase;
const fixtures = await mkdtemp(join(tmpdir(), "app-migrations-"));

beforeAll(async () => {
  testDb = await startTestDatabase();
}, 120_000);

afterAll(async () => {
  await testDb?.stop();
  await rm(fixtures, { recursive: true, force: true });
});

async function tables(): Promise<string[]> {
  const { pool, close } = createDatabase(testDb.url);
  const { rows } = await pool.query<{ table_name: string }>(
    "select table_name from information_schema.tables where table_schema = 'public' order by 1",
  );
  await close();
  return rows.map((r) => r.table_name);
}

/** An app migration set as drizzle-kit writes it: SQL files plus meta/_journal.json. */
async function appMigrations(sql: string): Promise<string> {
  const folder = join(fixtures, "app-migrations");
  await mkdir(join(folder, "meta"), { recursive: true });
  await writeFile(join(folder, "0000_notes.sql"), sql);
  const entry = { idx: 0, version: "7", when: 1, tag: "0000_notes", breakpoints: true };
  await writeFile(
    join(folder, "meta", "_journal.json"),
    JSON.stringify({ version: "7", dialect: "postgresql", entries: [entry] }),
  );
  return folder;
}

describe("migrations", () => {
  it("create every table", async () => {
    expect(await tables()).toEqual([
      "accounts",
      "audit_log",
      "email_log",
      "email_suppression",
      "rate_limits",
      "sessions",
      "users",
      "verifications",
    ]);
  });

  it("are safe to re-run", async () => {
    await expect(runMigrations(testDb.url)).resolves.toBeUndefined();
  });

  // ADR 0031: the app's tables are a second migration set, applied after chainsaw's, so template
  // migrations never collide with an app's.
  it("apply the app's own set after chainsaw's, tracked separately", async () => {
    const app = await appMigrations(
      `CREATE TABLE "notes" ("id" text PRIMARY KEY NOT NULL, "user_id" text NOT NULL);
--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "notes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade;`,
    );
    await runMigrations(testDb.url, { chainsaw: migrationsFolder, app });
    await runMigrations(testDb.url, { chainsaw: migrationsFolder, app }); // re-run: no-op
    expect(await tables()).toContain("notes");

    const { pool, close } = createDatabase(testDb.url);
    const counts = await pool.query<{ chainsaw: string; app: string }>(
      `select (select count(*) from drizzle.__drizzle_migrations) as chainsaw,
              (select count(*) from drizzle.__drizzle_app_migrations) as app`,
    );
    await close();
    const journal = JSON.parse(
      await readFile(join(migrationsFolder, "meta", "_journal.json"), "utf8"),
    ) as { entries: unknown[] };
    expect(counts.rows[0]).toEqual({ chainsaw: String(journal.entries.length), app: "1" });
  });

  it("skip the app's set while the app has no migrations yet", async () => {
    const none = join(fixtures, "no-app-migrations");
    await expect(
      runMigrations(testDb.url, { chainsaw: migrationsFolder, app: none }),
    ).resolves.toBeUndefined();
  });
});
