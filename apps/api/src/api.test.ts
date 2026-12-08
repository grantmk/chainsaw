import request from "supertest";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users } from "@chainsaw/db/schema";
import { errorResponseSchema, healthResponseSchema, meResponseSchema } from "@chainsaw/shared";
import { startTestApp, TEST_ORIGIN, type TestApp } from "./test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
}, 120_000);
afterAll(async () => t?.stop());

describe("request IDs and errors", () => {
  it("/health reports ok, version and a request ID", async () => {
    const res = await request(t.app).get("/health").expect(200);
    const body = healthResponseSchema.parse(res.body);
    expect(body).toMatchObject({ status: "ok", appEnv: "development", checks: { database: "ok" } });
    expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("reuses the client's x-request-id and returns it in error bodies", async () => {
    const res = await request(t.app)
      .get("/nope")
      .set("x-request-id", "client-req-1234")
      .expect(404);
    expect(res.headers["x-request-id"]).toBe("client-req-1234");
    const body = errorResponseSchema.parse(res.body);
    expect(body.error).toMatchObject({ code: "not_found", requestId: "client-req-1234" });
  });

  it("turns malformed JSON into a 400", async () => {
    const res = await request(t.app)
      .post("/nope")
      .set("content-type", "application/json")
      .send("{not json")
      .expect(400);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("validation_failed");
  });

  it("rejects /v1/me without a session", async () => {
    const res = await request(t.app).get("/v1/me").expect(401);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("unauthorized");
  });
});

describe("email one-time-code sign-in and account deletion", () => {
  const email = "otp-user@example.com";
  let cookie: string[];

  it("sends a sign-in code", async () => {
    await request(t.app)
      .post("/v1/auth/email-otp/send-verification-otp")
      .set("origin", TEST_ORIGIN)
      .set("x-request-id", "otp-request-0001")
      .send({ email, type: "sign-in" })
      .expect(200);
    const sent = t.otps.find((o) => o.email === email);
    // The request ID reaches code Better Auth calls, so the email log can be traced to the request.
    expect(sent).toMatchObject({ purpose: "sign-in", requestId: "otp-request-0001" });
    expect(sent?.otp).toMatch(/^\d{6}$/);
  });

  it("rejects a wrong code", async () => {
    const res = await request(t.app)
      .post("/v1/auth/sign-in/email-otp")
      .set("origin", TEST_ORIGIN)
      .send({ email, otp: "000000" });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("signs in with the right code and creates the user", async () => {
    const otp = t.otps.findLast((o) => o.email === email)?.otp;
    const res = await request(t.app)
      .post("/v1/auth/sign-in/email-otp")
      .set("origin", TEST_ORIGIN)
      .send({ email, otp })
      .expect(200);
    cookie = res.headers["set-cookie"] as unknown as string[];
    expect(cookie.join(";")).toContain("session_token");

    const me = await request(t.app).get("/v1/me").set("Cookie", cookie).expect(200);
    expect(meResponseSchema.parse(me.body).user).toMatchObject({ email, emailVerified: true });
  });

  it("deletes the account, its sessions and the user row", async () => {
    await request(t.app)
      .post("/v1/auth/delete-user")
      .set("origin", TEST_ORIGIN)
      .set("Cookie", cookie)
      .send({})
      .expect(200);
    await request(t.app).get("/v1/me").set("Cookie", cookie).expect(401);
    const rows = await t.database.db.select().from(users).where(eq(users.email, email));
    expect(rows).toEqual([]);
  });
});
