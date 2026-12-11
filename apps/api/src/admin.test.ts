import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema } from "@chainsaw/db";
import {
  adminAuditListResponseSchema,
  adminEmailListResponseSchema,
  adminRequestLookupResponseSchema,
  adminStatsResponseSchema,
  adminUserDetailResponseSchema,
  adminUserListResponseSchema,
  requestIdPrefix,
} from "@chainsaw/shared";
import { signIn, startTestApp, TEST_ORIGIN, type TestApp } from "./test/harness.ts";

let t: TestApp;
let adminCookie: string[];
let userCookie: string[];

beforeAll(async () => {
  t = await startTestApp();
  adminCookie = await signIn(t, "admin@example.com", { role: "admin" });
  userCookie = await signIn(t, "user@example.com");
  for (const n of [1, 2, 3]) await signIn(t, `extra${String(n)}@example.com`);
}, 120_000);

afterAll(async () => {
  await t.stop();
});

const get = (path: string, cookie: string[]) =>
  request(t.app).get(path).set("origin", TEST_ORIGIN).set("Cookie", cookie);

describe("/v1/admin", () => {
  it("needs a signed-in admin", async () => {
    await request(t.app).get("/v1/admin/users").expect(401);
    await get("/v1/admin/users", userCookie).expect(403);
    await get("/v1/admin/stats", userCookie).expect(403);
  });

  it("lists users with paging, sorting and search", async () => {
    const page = adminUserListResponseSchema.parse(
      (await get("/v1/admin/users?page=1&perPage=2&sort=email&order=asc", adminCookie).expect(200))
        .body,
    );
    expect(page.total).toBe(5);
    expect(page.data.map((u) => u.email)).toEqual(["admin@example.com", "extra1@example.com"]);

    const found = adminUserListResponseSchema.parse(
      (await get("/v1/admin/users?q=USER@", adminCookie).expect(200)).body,
    );
    expect(found.data.map((u) => u.email)).toEqual(["user@example.com"]);
    expect(found.data[0]?.role).toBe("user");
  });

  it("rejects a sort field that isn't a column", async () => {
    await get("/v1/admin/users?sort=password", adminCookie).expect(400);
  });

  it("shows a user's sessions and emails", async () => {
    const list = adminUserListResponseSchema.parse(
      (await get("/v1/admin/users?q=user@example.com", adminCookie).expect(200)).body,
    );
    const id = list.data[0]?.id ?? "";
    await t.database.db
      .insert(schema.emailLog)
      .values({ to: "user@example.com", template: "otp", userId: id, status: "sent" });
    const detail = adminUserDetailResponseSchema.parse(
      (await get(`/v1/admin/users/${id}`, adminCookie).expect(200)).body,
    );
    expect(detail.user.email).toBe("user@example.com");
    expect(detail.sessions.length).toBeGreaterThan(0);
    expect(detail.emails.map((e) => e.template)).toContain("otp");
    await get("/v1/admin/users/nobody", adminCookie).expect(404);
  });

  it("counts users for the dashboard", async () => {
    const stats = adminStatsResponseSchema.parse(
      (await get("/v1/admin/stats", adminCookie).expect(200)).body,
    );
    expect(stats.users).toBe(5);
    expect(stats.newUsers7d).toBe(5);
    expect(stats.bannedUsers).toBe(0);
  });

  it("records a ban in the audit log, with who did it", async () => {
    const list = adminUserListResponseSchema.parse(
      (await get("/v1/admin/users?q=extra3", adminCookie).expect(200)).body,
    );
    const target = list.data[0]?.id ?? "";
    await request(t.app)
      .post("/v1/auth/admin/ban-user")
      .set("origin", TEST_ORIGIN)
      .set("Cookie", adminCookie)
      .send({ userId: target, banReason: "spam" })
      .expect(200);

    const audit = adminAuditListResponseSchema.parse(
      (await get("/v1/admin/audit-log", adminCookie).expect(200)).body,
    );
    const ban = audit.data.find((a) => a.action === "admin.ban-user");
    expect(ban?.targetId).toBe(target);
    expect(ban?.actorEmail).toBe("admin@example.com");

    const banned = adminUserListResponseSchema.parse(
      (await get("/v1/admin/users?q=extra3", adminCookie).expect(200)).body,
    );
    expect(banned.data[0]).toMatchObject({ banned: true, banReason: "spam" });
  });

  it("lists the email log, searchable by address", async () => {
    const emails = adminEmailListResponseSchema.parse(
      (await get("/v1/admin/emails?q=user@example", adminCookie).expect(200)).body,
    );
    expect(emails.total).toBeGreaterThan(0);
    expect(emails.data.every((e) => e.to === "user@example.com")).toBe(true);
  });

  it("finds records by the short error code users quote", async () => {
    const requestId = "3f9a1c2b-0000-4000-8000-000000000000";
    await t.database.db
      .insert(schema.emailLog)
      .values({ to: "someone@example.com", template: "otp", requestId, status: "failed" });
    const found = adminRequestLookupResponseSchema.parse(
      (await get("/v1/admin/requests/ERR-3F9A1C2B", adminCookie).expect(200)).body,
    );
    expect(found.emails.map((e) => e.requestId)).toEqual([requestId]);
    await get("/v1/admin/requests/not%20an%20id", adminCookie).expect(400);
  });
});

describe("requestIdPrefix", () => {
  it("accepts a short code or a request ID", () => {
    expect(requestIdPrefix("ERR-3F9A1C2B")).toBe("3f9a1c2b");
    expect(requestIdPrefix(" err-3f9a1c2b ")).toBe("3f9a1c2b");
    expect(requestIdPrefix("3F9A1C2B-0000-4000-8000-000000000000")).toBe(
      "3f9a1c2b-0000-4000-8000-000000000000",
    );
    expect(requestIdPrefix("drop table")).toBeNull();
  });
});
