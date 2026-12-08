import express from "express";
import { pino } from "pino";
import { pinoHttp } from "pino-http";
import request from "supertest";
import { describe, it } from "vitest";
import { errorHandler } from "./errors.ts";
import { requireTrustedOrigin } from "./origin-check.ts";

const app = express();
app.use(pinoHttp({ logger: pino({ level: "silent" }) }));
app.use("/v1", requireTrustedOrigin(["https://app.example.com"]));
app.post("/v1/things", (_req, res) => void res.json({ ok: true }));
app.get("/v1/things", (_req, res) => void res.json({ ok: true }));
app.use(errorHandler({ captureException: () => {}, shutdown: async () => {} }));

describe("requireTrustedOrigin", () => {
  it("refuses writes from other sites", async () => {
    await request(app).post("/v1/things").set("origin", "https://evil.example").expect(403);
  });
  it("allows writes from trusted origins and from clients without Origin (native apps)", async () => {
    await request(app).post("/v1/things").set("origin", "https://app.example.com").expect(200);
    await request(app).post("/v1/things").expect(200);
  });
  it("allows reads from anywhere (CORS still decides what browsers may read)", async () => {
    await request(app).get("/v1/things").set("origin", "https://evil.example").expect(200);
  });
});
