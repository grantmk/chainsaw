import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as appSchema from "./app-schema/index.ts";
import * as chainsawSchema from "./schema/index.ts";

/** chainsaw's tables and the app's (ADR 0031), for Drizzle's relational queries. */
const schema = { ...chainsawSchema, ...appSchema };

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  db: Db;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export function createDatabase(databaseUrl: string): Database {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  // Without a listener, an idle client's error (e.g. Postgres restarting) crashes the process.
  // The pool discards the broken client and the next query reconnects.
  pool.on("error", (err) => {
    console.error(JSON.stringify({ level: "error", msg: "postgres pool error", err: err.message }));
  });
  const db = drizzle(pool, { schema });
  return { db, pool, close: () => pool.end() };
}
