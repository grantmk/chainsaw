// Desktop apps (Tauri) load the web build from tauri://localhost (macOS) or http://tauri.localhost
// (Windows): a different site from the API, so browsers won't send its cookie. They sign in with a
// bearer token instead (docs/adr/0034-desktop-tauri-shell.md).
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { meResponseSchema } from "@chainsaw/shared";
import { randomIp, startTestApp, type TestApp } from "./test/harness.ts";

let t: TestApp;
beforeAll(async () => {
  t = await startTestApp();
}, 120_000);
afterAll(async () => {
  await t.stop();
});

describe.each(["tauri://localhost", "http://tauri.localhost"])("a desktop app on %s", (origin) => {
  it("may call the API from its origin and read the sign-in token", async () => {
    const res = await request(t.app)
      .options("/v1/auth/sign-in/email-otp")
      .set("origin", origin)
      .set("access-control-request-method", "POST")
      .expect(204);
    expect(res.headers["access-control-allow-origin"]).toBe(origin);
    const exposed = await request(t.app).get("/health").set("origin", origin);
    expect(exposed.headers["access-control-expose-headers"]).toMatch(/set-auth-token/);
  });

  it("signs in with an emailed code and uses the bearer token", async () => {
    const email = `desktop-${String(Date.now())}-${origin.length}@example.com`;
    const ip = randomIp();
    await request(t.app)
      .post("/v1/auth/email-otp/send-verification-otp")
      .set("origin", origin)
      .set("x-forwarded-for", ip)
      .send({ email, type: "sign-in" })
      .expect(200);
    const otp = t.otps.findLast((o) => o.email === email)?.otp;
    const signIn = await request(t.app)
      .post("/v1/auth/sign-in/email-otp")
      .set("origin", origin)
      .set("x-forwarded-for", ip)
      .send({ email, otp })
      .expect(200);
    const token = signIn.headers["set-auth-token"];
    expect(typeof token).toBe("string");

    const me = await request(t.app)
      .get("/v1/me")
      .set("origin", origin)
      .set("authorization", `Bearer ${String(token)}`)
      .expect(200);
    expect(meResponseSchema.parse(me.body).user.email).toBe(email);
  });
});

it("still refuses writes from other sites", async () => {
  await request(t.app).post("/v1/me").set("origin", "https://evil.example").send({}).expect(403);
});
