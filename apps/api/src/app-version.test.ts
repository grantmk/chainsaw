import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { pino } from "pino";
import { pinoHttp } from "pino-http";
import { errorResponseSchema } from "@chainsaw/shared";
import { requireMinAppVersion } from "./app-version.ts";
import { errorHandler } from "./errors.ts";

function app(min: string | undefined) {
  const a = express();
  a.use(pinoHttp({ logger: pino({ level: "silent" }) }));
  a.use("/v1", requireMinAppVersion(min));
  a.get("/v1/thing", (_req, res) => void res.json({ ok: true }));
  a.use(errorHandler({ captureException: () => {}, shutdown: async () => {} }));
  return a;
}

describe("requireMinAppVersion", () => {
  it("returns 426 upgrade_required for apps older than the minimum", async () => {
    const res = await request(app("2.0.0"))
      .get("/v1/thing")
      .set("x-app-version", "1.9.9")
      .expect(426);
    expect(errorResponseSchema.parse(res.body).error.code).toBe("upgrade_required");
  });

  it("allows equal or newer versions, prereleases of newer versions, and requests without a version", async () => {
    await request(app("2.0.0")).get("/v1/thing").set("x-app-version", "2.0.0").expect(200);
    await request(app("2.0.0")).get("/v1/thing").set("x-app-version", "2.1.0-beta.1").expect(200);
    await request(app("2.0.0")).get("/v1/thing").expect(200);
  });

  it("does nothing when no minimum is configured", async () => {
    await request(app(undefined)).get("/v1/thing").set("x-app-version", "0.0.1").expect(200);
  });

  it("ignores malformed versions rather than locking people out", async () => {
    await request(app("2.0.0")).get("/v1/thing").set("x-app-version", "banana").expect(200);
  });
});
