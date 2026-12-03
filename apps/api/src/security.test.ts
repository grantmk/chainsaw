/** Regression tests for the security audit (docs/DEBUGGING.md "Known gotchas" explains each). */
import { eq, like, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, emailLog, sessions, users, verifications } from "@chainsaw/db/schema";
import { errorResponseSchema } from "@chainsaw/shared";
import { randomIp, signIn, startTestApp, TEST_ORIGIN, type TestApp } from "./test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp({
    SES_SNS_TOPIC_ARN: "arn:aws:sns:eu-west-1:1:ses",
    AUTH_RATE_LIMIT: "on",
  });
}, 120_000);
afterAll(async () => t?.stop());

describe("rate limiting", () => {
  it("limits sign-in code requests per client IP", async () => {
    const ip = randomIp();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await request(t.app)
        .post("/v1/auth/email-otp/send-verification-otp")
        .set("origin", TEST_ORIGIN)
        .set("x-forwarded-for", ip)
        .send({ email: `rl-${i}@example.com`, type: "sign-in" });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
    // A different client is unaffected.
    await request(t.app)
      .post("/v1/auth/email-otp/send-verification-otp")
      .set("origin", TEST_ORIGIN)
      .set("x-forwarded-for", randomIp())
      .send({ email: "other@example.com", type: "sign-in" })
      .expect(200);
  });

  it("stores one-time codes hashed, not in plain text", async () => {
    await signIn(t, "hashed@example.com");
    await request(t.app)
      .post("/v1/auth/email-otp/send-verification-otp")
      .set("origin", TEST_ORIGIN)
      .set("x-forwarded-for", randomIp())
      .send({ email: "hashed@example.com", type: "sign-in" })
      .expect(200);
    const code = t.otps.findLast((o) => o.email === "hashed@example.com")?.otp ?? "";
    const rows = await t.database.db
      .select()
      .from(verifications)
      .where(like(verifications.identifier, "%hashed@example.com%"));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.value).not.toContain(code);
  });
});

describe("account deletion", () => {
  it("needs a fresh sign-in after a day, then works and removes the user's email records", async () => {
    const email = "leaver@example.com";
    const cookie = await signIn(t, email);
    await t.database.db.insert(emailLog).values({ to: email, template: "otp", status: "sent" });

    // Make the session look 2 days old: Better Auth refuses deletion without a fresh session.
    await t.database.db.execute(sql`update ${sessions} set created_at = now() - interval '2 days'`);
    const stale = await request(t.app)
      .post("/v1/auth/delete-user")
      .set("origin", TEST_ORIGIN)
      .set("Cookie", cookie)
      .send({});
    expect(stale.status).toBe(400);

    // The app re-verifies with an emailed code (a fresh sign-in), then deletes.
    const fresh = await signIn(t, email);
    await request(t.app)
      .post("/v1/auth/delete-user")
      .set("origin", TEST_ORIGIN)
      .set("Cookie", fresh)
      .send({})
      .expect(200);

    expect(await t.database.db.select().from(users).where(eq(users.email, email))).toEqual([]);
    expect(await t.database.db.select().from(emailLog).where(eq(emailLog.to, email))).toEqual([]);
    expect(
      await t.database.db
        .select()
        .from(verifications)
        .where(like(verifications.identifier, `%${email}%`)),
    ).toEqual([]);
  });
});

describe("admin audit trail", () => {
  it("records admin actions in audit_log", async () => {
    const admin = await signIn(t, "boss@example.com", { role: "admin" });
    await signIn(t, "target@example.com");
    const [target] = await t.database.db
      .select()
      .from(users)
      .where(eq(users.email, "target@example.com"));
    await request(t.app)
      .post("/v1/auth/admin/ban-user")
      .set("origin", TEST_ORIGIN)
      .set("Cookie", admin)
      .set("x-request-id", "audit-request-01")
      .send({ userId: target?.id, banReason: "test" })
      .expect(200);
    const rows = await t.database.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "admin.ban-user"));
    expect(rows[0]).toMatchObject({ targetId: target?.id, requestId: "audit-request-01" });
  });
});

describe("logging", () => {
  it("puts userId on the request log line and strips query strings from logged URLs", async () => {
    const cookie = await signIn(t, "logged@example.com");
    await request(t.app)
      .get("/v1/me?token=secret-value")
      .set("Cookie", cookie)
      .set("x-request-id", "log-request-0001")
      .expect(200);
    const line = t.logs.find(
      (l) => (l.req as { id?: string } | undefined)?.id === "log-request-0001",
    );
    expect(line).toBeDefined();
    expect(line?.userId).toEqual(expect.any(String));
    expect(JSON.stringify(t.logs)).not.toContain("secret-value");
  });
});

describe("request body errors", () => {
  it("answers 413 for oversized JSON bodies without reporting to telemetry", async () => {
    t.telemetry.captureException.mockClear();
    const res = await request(t.app)
      .post("/v1/anything")
      .set("content-type", "application/json")
      .send(JSON.stringify({ blob: "x".repeat(2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("payload_too_large");
    expect(t.telemetry.captureException).not.toHaveBeenCalled();
  });

  it("answers 400 for non-JSON SES webhook bodies", async () => {
    t.telemetry.captureException.mockClear();
    await request(t.app)
      .post("/v1/webhooks/ses")
      .set("content-type", "text/plain")
      .send("not json")
      .expect(400);
    expect(t.telemetry.captureException).not.toHaveBeenCalled();
  });
});
