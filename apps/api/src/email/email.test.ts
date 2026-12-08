import { eq } from "drizzle-orm";
import nodemailer, { type Transporter } from "nodemailer";
import { pino } from "pino";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "@chainsaw/db";
import { emailLog, emailSuppression } from "@chainsaw/db/schema";
import { startTestDatabase, type TestDatabase } from "@chainsaw/db/testing";
import type { EmailMessage } from "@chainsaw/emails";
import { createBoss, QUEUES } from "../jobs.ts";
import {
  deliverEmail,
  isAllowlisted,
  providerMessageId,
  queueEmail,
  type EmailJob,
} from "./send.ts";

let testDb: TestDatabase;
let database: Database;
let boss: PgBoss;

beforeAll(async () => {
  testDb = await startTestDatabase();
  database = createDatabase(testDb.url);
  boss = await createBoss(testDb.url, pino({ level: "silent" }));
}, 120_000);
afterAll(async () => {
  await boss?.stop({ graceful: false });
  await database?.close();
  await testDb?.stop();
});

const message: EmailMessage = {
  template: "otp",
  props: { appName: "Test App", code: "424242", purpose: "sign-in", expiresInMinutes: 10 },
};
const jsonTransport = nodemailer.createTransport({ jsonTransport: true });
const devEnv = { APP_ENV: "development" as const, EMAIL_ALLOWLIST: [] };

async function statusOf(id: string) {
  const [row] = await database.db.select().from(emailLog).where(eq(emailLog.id, id));
  return row;
}

describe("queue → worker → send", () => {
  it("records the email, queues a job, and the worker sends it", async () => {
    const id = await queueEmail(
      { db: database.db, boss },
      { to: "Person@Example.com", message, requestId: "req-1" },
    );
    expect(await statusOf(id)).toMatchObject({
      status: "queued",
      to: "person@example.com",
      requestId: "req-1",
    });

    const [job] = await boss.fetch<EmailJob>(QUEUES.email);
    if (!job) throw new Error("expected a queued email job");
    expect(job.data.emailLogId).toBe(id);

    const result = await deliverEmail(
      { db: database.db, transport: jsonTransport, from: "Test <t@example.com>", env: devEnv },
      job.data,
    );
    expect(result).toBe("sent");
    const row = await statusOf(id);
    expect(row?.status).toBe("sent");
    expect(row?.sentAt).toBeInstanceOf(Date);
    expect(row?.providerMessageId).toBeTruthy();
  });

  it("never sends to suppressed addresses", async () => {
    await database.db
      .insert(emailSuppression)
      .values({ email: "bounced@example.com", reason: "bounce" });
    const id = await queueEmail({ db: database.db, boss }, { to: "bounced@example.com", message });
    const result = await deliverEmail(
      { db: database.db, transport: jsonTransport, from: "t@example.com", env: devEnv },
      { emailLogId: id, to: "bounced@example.com", message },
    );
    expect(result).toBe("blocked");
    expect(await statusOf(id)).toMatchObject({ status: "blocked", error: "suppressed (bounce)" });
  });

  it("in staging, only emails the allowlist", async () => {
    const env = { APP_ENV: "staging" as const, EMAIL_ALLOWLIST: ["@example.com"] };
    const deps = { db: database.db, transport: jsonTransport, from: "t@example.com", env };
    const blockedId = await queueEmail(
      { db: database.db, boss },
      { to: "real.person@gmail.com", message },
    );
    expect(
      await deliverEmail(deps, { emailLogId: blockedId, to: "real.person@gmail.com", message }),
    ).toBe("blocked");
    const okId = await queueEmail({ db: database.db, boss }, { to: "tester@example.com", message });
    expect(await deliverEmail(deps, { emailLogId: okId, to: "tester@example.com", message })).toBe(
      "sent",
    );
  });

  it("records failures and rethrows so pg-boss retries", async () => {
    const failing = {
      sendMail: async () => Promise.reject(new Error("SES throttled")),
    } as unknown as Transporter;
    const id = await queueEmail({ db: database.db, boss }, { to: "x@example.com", message });
    await expect(
      deliverEmail(
        { db: database.db, transport: failing, from: "t@example.com", env: devEnv },
        { emailLogId: id, to: "x@example.com", message },
      ),
    ).rejects.toThrow("SES throttled");
    expect(await statusOf(id)).toMatchObject({ status: "failed", error: "SES throttled" });
  });
});

describe("helpers", () => {
  it("matches allowlist entries by address or @domain", () => {
    expect(isAllowlisted("a@example.com", ["@example.com"])).toBe(true);
    expect(isAllowlisted("a@example.com", ["a@example.com"])).toBe(true);
    expect(isAllowlisted("a@evil.com", ["@example.com"])).toBe(false);
  });

  it("extracts the bare SES message ID", () => {
    expect(providerMessageId("<0102019abc-def@eu-west-1.amazonses.com>")).toBe("0102019abc-def");
    expect(providerMessageId("<abc@mailpit>")).toBe("<abc@mailpit>");
    expect(providerMessageId(undefined)).toBeNull();
  });
});
