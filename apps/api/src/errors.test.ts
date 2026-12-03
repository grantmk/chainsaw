import express from "express";
import { pino } from "pino";
import { pinoHttp } from "pino-http";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { errorResponseSchema } from "@chainsaw/shared";
import { errorHandler, HttpError } from "./errors.ts";

function appThatThrows(error: unknown) {
  const telemetry = { captureException: vi.fn(), shutdown: async () => {} };
  const app = express();
  app.use(pinoHttp({ logger: pino({ level: "silent" }), genReqId: () => "req-test-0001" }));
  app.get("/boom", () => {
    throw error;
  });
  app.use(errorHandler(telemetry));
  return { app, telemetry };
}

describe("errorHandler", () => {
  it("hides unexpected errors, returns the request ID and reports to telemetry", async () => {
    const { app, telemetry } = appThatThrows(new Error("db exploded: password=secret"));
    const res = await request(app).get("/boom").expect(500);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error).toMatchObject({ code: "internal_error", requestId: "req-test-0001" });
    expect(JSON.stringify(body)).not.toContain("secret");
    expect(telemetry.captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ requestId: "req-test-0001", path: "/boom" }),
    );
  });

  it("maps HttpError and does not report it", async () => {
    const { app, telemetry } = appThatThrows(new HttpError(409, "conflict", "Already exists"));
    const res = await request(app).get("/boom").expect(409);
    expect(errorResponseSchema.parse(res.body).error).toMatchObject({
      code: "conflict",
      message: "Already exists",
    });
    expect(telemetry.captureException).not.toHaveBeenCalled();
  });

  it("maps Zod errors to field errors", async () => {
    const parsed = z.object({ email: z.email() }).safeParse({ email: "nope" });
    const { app } = appThatThrows(parsed.error);
    const res = await request(app).get("/boom").expect(400);
    const body = errorResponseSchema.parse(res.body);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.fields?.email?.length).toBeGreaterThan(0);
  });
});
