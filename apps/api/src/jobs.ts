import { PgBoss } from "pg-boss";
import type { Logger } from "./logger.ts";

/** Background jobs run on pg-boss, using Postgres as the queue (docs/adr/0003-...). */
export const QUEUES = {
  email: "email.send",
} as const;

export async function createBoss(databaseUrl: string, logger: Logger): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: databaseUrl, schema: "pgboss" });
  boss.on("error", (err) => {
    logger.error({ err }, "pg-boss error");
  });
  await boss.start();
  // Email jobs carry one-time codes, so don't keep finished jobs around for long.
  await boss.createQueue(QUEUES.email, { deleteAfterSeconds: 60 * 60 });
  return boss;
}
