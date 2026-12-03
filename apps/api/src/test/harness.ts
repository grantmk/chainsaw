/** Test harness: the real app wired to a throwaway Postgres (Testcontainers). */
import { randomInt } from "node:crypto";
import { Writable } from "node:stream";
import { eq } from "drizzle-orm";
import request from "supertest";
import { vi } from "vitest";
import { parseEnv, type Env } from "@chainsaw/config";
import { createDatabase, type Database } from "@chainsaw/db";
import { users } from "@chainsaw/db/schema";
import { startTestDatabase } from "@chainsaw/db/testing";
import type { ServerTelemetry } from "@chainsaw/telemetry/server";
import { createApp } from "../app.ts";
import { createAuth, type OtpPurpose } from "../auth.ts";
import { createLogger } from "../logger.ts";
import { currentRequestId } from "../request-context.ts";
import type { SnsVerifier } from "../webhooks/ses.ts";

export const TEST_ORIGIN = "http://localhost:5173";

export interface TestApp {
  app: ReturnType<typeof createApp>;
  env: Env;
  database: Database;
  otps: { email: string; otp: string; purpose: OtpPurpose; requestId: string | undefined }[];
  /** Every log line the app wrote, parsed. */
  logs: Record<string, unknown>[];
  telemetry: ServerTelemetry & { captureException: ReturnType<typeof vi.fn> };
  verifier: SnsVerifier & { valid: boolean };
  confirmedSubscriptions: string[];
  stop(): Promise<void>;
}

export function testEnv(databaseUrl: string, overrides: Record<string, string> = {}): Env {
  return parseEnv({
    APP_ENV: "development",
    DATABASE_URL: databaseUrl,
    API_URL: "http://localhost:3000",
    WEB_ORIGINS: TEST_ORIGIN,
    BETTER_AUTH_SECRET: "test-secret-that-is-at-least-32-characters-long",
    SMTP_URL: "smtp://localhost:1025",
    LOG_LEVEL: "info",
    ...overrides,
  });
}

/** A fresh client IP per call, so per-IP rate limits don't couple unrelated tests. */
export function randomIp(): string {
  return `203.0.${randomInt(0, 255)}.${randomInt(1, 254)}`;
}

export async function startTestApp(envOverrides: Record<string, string> = {}): Promise<TestApp> {
  const testDb = await startTestDatabase();
  const env = testEnv(testDb.url, envOverrides);
  const database = createDatabase(testDb.url);
  const otps: TestApp["otps"] = [];
  const logs: TestApp["logs"] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      for (const line of chunk.toString().split("\n").filter(Boolean))
        logs.push(JSON.parse(line) as Record<string, unknown>);
      cb();
    },
  });
  const telemetry = { captureException: vi.fn(), shutdown: async () => {} };
  const verifier = {
    valid: true,
    async verify() {
      if (!verifier.valid) throw new Error("bad signature");
    },
  };
  const confirmedSubscriptions: string[] = [];
  const auth = createAuth({
    db: database.db,
    env,
    appName: "Test App",
    appScheme: "testapp",
    sendOtpEmail: async (input) => void otps.push({ ...input, requestId: currentRequestId() }),
  });
  const app = createApp({
    env,
    database,
    auth,
    telemetry,
    logger: createLogger(env, sink),
    snsVerifier: verifier,
    confirmSnsSubscription: async (url) => void confirmedSubscriptions.push(url),
  });
  return {
    app,
    env,
    database,
    otps,
    logs,
    telemetry,
    verifier,
    confirmedSubscriptions,
    stop: async () => {
      await database.close();
      await testDb.stop();
    },
  };
}

/** Signs in through the real email-code flow and returns the session cookie. */
export async function signIn(
  t: TestApp,
  email: string,
  options: { role?: "admin" | "user" } = {},
): Promise<string[]> {
  const ip = randomIp();
  await request(t.app)
    .post("/v1/auth/email-otp/send-verification-otp")
    .set("origin", TEST_ORIGIN)
    .set("x-forwarded-for", ip)
    .send({ email, type: "sign-in" })
    .expect(200);
  const otp = t.otps.findLast((o) => o.email === email)?.otp;
  const res = await request(t.app)
    .post("/v1/auth/sign-in/email-otp")
    .set("origin", TEST_ORIGIN)
    .set("x-forwarded-for", ip)
    .send({ email, otp })
    .expect(200);
  if (options.role)
    await t.database.db.update(users).set({ role: options.role }).where(eq(users.email, email));
  return res.headers["set-cookie"] as unknown as string[];
}
