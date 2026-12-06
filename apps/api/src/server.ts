/** API entrypoint. The worker (worker.ts) runs from the same image with a different command. */
import { parseEnv, posthogHostFor } from "@chainsaw/config";
import { createDatabase } from "@chainsaw/db";
import { createServerTelemetry } from "@chainsaw/telemetry/server";
import { createApp } from "./app.ts";
import { appConfig } from "./app-config.ts";
import { createAuth } from "./auth.ts";
import { queueEmail } from "./email/send.ts";
import { createBoss } from "./jobs.ts";
import { currentRequestId } from "./request-context.ts";
import { createLogger } from "./logger.ts";
import { awsSnsVerifier } from "./webhooks/ses.ts";

const env = parseEnv();
const logger = createLogger(env);
const database = createDatabase(env.DATABASE_URL);
const boss = await createBoss(env.DATABASE_URL, logger);
const telemetry = createServerTelemetry({
  apiKey: env.POSTHOG_KEY,
  host: env.POSTHOG_HOST ?? posthogHostFor(appConfig.posthogRegion),
  context: { appEnv: env.APP_ENV, version: env.APP_VERSION, gitSha: env.GIT_SHA },
});

const auth = createAuth({
  db: database.db,
  env,
  appName: appConfig.name,
  appScheme: appConfig.scheme,
  sendOtpEmail: async ({ email, otp, purpose }) => {
    const requestId = currentRequestId();
    await queueEmail(
      { db: database.db, boss },
      {
        to: email,
        message: {
          template: "otp",
          props: { appName: appConfig.name, code: otp, purpose, expiresInMinutes: 10 },
        },
        ...(requestId ? { requestId } : {}),
      },
    );
  },
});

const app = createApp({ env, database, auth, telemetry, logger, snsVerifier: awsSnsVerifier() });
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, url: env.API_URL }, "API listening");
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "shutting down");
  // Stop accepting connections and wait for in-flight requests (Kamal waits before killing us).
  await new Promise<void>((resolve) =>
    server.close(() => {
      resolve();
    }),
  );
  await boss.stop({ graceful: true });
  await database.close();
  await telemetry.shutdown();
  process.exit(0);
}
process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));
