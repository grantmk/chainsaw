import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { toNodeHandler } from "better-auth/node";
import type { Env } from "@chainsaw/config";
import type { Database } from "@chainsaw/db";
import type { HealthResponse, MeResponse } from "@chainsaw/shared";
import type { ServerTelemetry } from "@chainsaw/telemetry/server";
import type { Auth } from "./auth.ts";
import { errorHandler, notFoundHandler } from "./errors.ts";
import type { Logger } from "./logger.ts";
import { requireMinAppVersion } from "./app-version.ts";
import { requestContextMiddleware } from "./request-context.ts";
import { requireSession } from "./session.ts";
import { sesWebhookRouter, type SnsVerifier } from "./webhooks/ses.ts";

export interface AppDeps {
  env: Env;
  database: Database;
  auth: Auth;
  telemetry: ServerTelemetry;
  logger: Logger;
  snsVerifier: SnsVerifier;
  confirmSnsSubscription?: (url: string) => Promise<void>;
}

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export function createApp(deps: AppDeps): Express {
  const { env, database, auth } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind kamal-proxy / Cloudflare

  // Request IDs: reuse the client's x-request-id, or create one; echo it back; put it on every log line.
  app.use(
    pinoHttp({
      logger: deps.logger,
      genReqId(req, res) {
        const incoming = req.headers["x-request-id"];
        const id =
          typeof incoming === "string" && REQUEST_ID.test(incoming) ? incoming : randomUUID();
        res.setHeader("x-request-id", id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === "/health" },
    }),
  );
  app.use(requestContextMiddleware);
  app.use(helmet());
  app.use(cors({ origin: env.WEB_ORIGINS, credentials: true, exposedHeaders: ["x-request-id"] }));

  // Old app versions get 426 everywhere under /v1, including sign-in.
  app.use("/v1", requireMinAppVersion(env.MIN_APP_VERSION));

  // Better Auth needs the raw body, so it's mounted before the JSON parser.
  app.all("/v1/auth/*splat", toNodeHandler(auth));
  app.use(
    "/v1/webhooks/ses",
    sesWebhookRouter({
      db: database.db,
      topicArn: env.SES_SNS_TOPIC_ARN,
      verifier: deps.snsVerifier,
      ...(deps.confirmSnsSubscription ? { confirmSubscription: deps.confirmSnsSubscription } : {}),
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  app.get("/health", async (_req, res) => {
    let database_: HealthResponse["checks"]["database"] = "ok";
    try {
      await database.db.execute(sql`select 1`);
    } catch {
      database_ = "error";
    }
    const body: HealthResponse = {
      status: database_ === "ok" ? "ok" : "degraded",
      appEnv: env.APP_ENV,
      version: env.APP_VERSION,
      gitSha: env.GIT_SHA,
      checks: { database: database_ },
    };
    res.status(database_ === "ok" ? 200 : 503).json(body);
  });

  app.get("/v1/me", requireSession(auth), (_req, res) => {
    const user = res.locals.user as MeResponse["user"];
    const body: MeResponse = {
      user: { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified },
    };
    res.json(body);
  });

  app.use(notFoundHandler);
  app.use(errorHandler(deps.telemetry));
  return app;
}
