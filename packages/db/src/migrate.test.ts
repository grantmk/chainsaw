import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase } from "./client.ts";
import { runMigrations } from "./migrate.ts";
import { startTestDatabase, type TestDatabase } from "./testing.ts";

let testDb: TestDatabase;

beforeAll(async () => {
  testDb = await startTestDatabase();
}, 120_000);

afterAll(async () => {
  await testDb?.stop();
});

describe("migrations", () => {
  it("create every table", async () => {
    const { pool, close } = createDatabase(testDb.url);
    const { rows } = await pool.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema = 'public' order by 1",
    );
    await close();
    expect(rows.map((r) => r.table_name)).toEqual([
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
});
