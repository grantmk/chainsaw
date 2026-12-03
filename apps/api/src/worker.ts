/** Background job worker: same image as the API, different command (docs/decisions/0022-kamal-deploys.md). */
import { parseEnv, posthogHostFor } from "@chainsaw/config";
import { createDatabase } from "@chainsaw/db";
import { createServerTelemetry } from "@chainsaw/telemetry/server";
import { appConfig } from "./app-config.ts";
import { deliverEmail, type EmailJob } from "./email/send.ts";
import { createMailTransport } from "./email/transport.ts";
import { createBoss, QUEUES } from "./jobs.ts";
import { createLogger } from "./logger.ts";

const env = parseEnv();
const logger = createLogger(env).child({ process: "worker" });
const database = createDatabase(env.DATABASE_URL);
const boss = await createBoss(env.DATABASE_URL, logger);
const telemetry = createServerTelemetry({
  apiKey: env.POSTHOG_KEY,
  host: env.POSTHOG_HOST ?? posthogHostFor(appConfig.posthogRegion),
  context: { appEnv: env.APP_ENV, version: env.APP_VERSION, gitSha: env.GIT_SHA },
});
const deliverDeps = {
  db: database.db,
  transport: createMailTransport(env),
  from: appConfig.emailFrom,
  env,
};

await boss.work<EmailJob>(QUEUES.email, async ([job]) => {
  if (!job) return;
  const log = logger.child({
    jobId: job.id,
    emailLogId: job.data.emailLogId,
    template: job.data.message.template,
  });
  try {
    const result = await deliverEmail(deliverDeps, job.data);
    log.info({ result }, "email processed");
  } catch (err) {
    log.error({ err }, "email delivery failed; pg-boss will retry");
    telemetry.captureException(err, { jobId: job.id, queue: QUEUES.email });
    throw err;
  }
});
logger.info("worker started");

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  await boss.stop({ graceful: true });
  await database.close();
  await telemetry.shutdown();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
