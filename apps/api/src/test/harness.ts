/** Test harness: the real app wired to a throwaway Postgres (Testcontainers). */
import { pino } from "pino";
import { vi } from "vitest";
import { parseEnv, type Env } from "@chainsaw/config";
import { createDatabase, type Database } from "@chainsaw/db";
import { startTestDatabase } from "@chainsaw/db/testing";
import type { ServerTelemetry } from "@chainsaw/telemetry/server";
import { createApp } from "../app.ts";
import { createAuth, type OtpPurpose } from "../auth.ts";
import { currentRequestId } from "../request-context.ts";
import type { SnsVerifier } from "../webhooks/ses.ts";

export const TEST_ORIGIN = "http://localhost:5173";

export interface TestApp {
  app: ReturnType<typeof createApp>;
  env: Env;
  database: Database;
  otps: { email: string; otp: string; purpose: OtpPurpose; requestId: string | undefined }[];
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
    LOG_LEVEL: "silent",
    ...overrides,
  });
}

export async function startTestApp(envOverrides: Record<string, string> = {}): Promise<TestApp> {
  const testDb = await startTestDatabase();
  const env = testEnv(testDb.url, envOverrides);
  const database = createDatabase(testDb.url);
  const otps: TestApp["otps"] = [];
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
    logger: pino({ level: "silent" }),
    snsVerifier: verifier,
    confirmSnsSubscription: async (url) => void confirmedSubscriptions.push(url),
  });
  return {
    app,
    env,
    database,
    otps,
    telemetry,
    verifier,
    confirmedSubscriptions,
    stop: async () => {
      await database.close();
      await testDb.stop();
    },
  };
}
