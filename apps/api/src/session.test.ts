import express from "express";
import { pino } from "pino";
import { pinoHttp } from "pino-http";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { errorResponseSchema } from "@chainsaw/shared";
import { errorHandler } from "./errors.ts";
import { parseBody } from "./http.ts";
import { requireRole, requireSession } from "./session.ts";

function appWithUser(role: string | null) {
  const auth = {
    api: {
      getSession: async () =>
        role === null
          ? null
          : { user: { id: "u1", email: "u@example.com", name: "U", emailVerified: true, role } },
    },
  } as unknown as Parameters<typeof requireSession>[0];
  const app = express();
  app.use(pinoHttp({ logger: pino({ level: "silent" }) }));
  app.use(express.json());
  app.post("/admin-only", requireSession(auth), requireRole("admin"), (req, res) => {
    const body = parseBody(z.object({ title: z.string().min(1) }), req);
    res.json({ ok: true, title: body.title });
  });
  app.use(errorHandler({ captureException: () => {}, shutdown: async () => {} }));
  return app;
}

describe("requireSession + requireRole + parseBody", () => {
  it("401 without a session, 403 for the wrong role", async () => {
    await request(appWithUser(null)).post("/admin-only").send({ title: "x" }).expect(401);
    await request(appWithUser("user")).post("/admin-only").send({ title: "x" }).expect(403);
  });

  it("validates the body and returns field errors", async () => {
    const res = await request(appWithUser("admin"))
      .post("/admin-only")
      .send({ title: "" })
      .expect(400);
    expect(errorResponseSchema.parse(res.body).error.fields?.title).toBeDefined();
    await request(appWithUser("admin"))
      .post("/admin-only")
      .send({ title: "Hello" })
      .expect(200, { ok: true, title: "Hello" });
  });
});
