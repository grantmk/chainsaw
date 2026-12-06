import type { ErrorRequestHandler, RequestHandler } from "express";
import { z, ZodError } from "zod";
import type { ErrorCode, ErrorResponse } from "@chainsaw/shared";
import type { ServerTelemetry } from "@chainsaw/telemetry/server";
import { requestIdOf } from "./request-context.ts";
import { sessionUser } from "./session-user.ts";

/** Throw this from handlers for expected errors (4xx). Anything else becomes a 500. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields: Record<string, string[]> | undefined;

  constructor(status: number, code: ErrorCode, message: string, fields?: Record<string, string[]>) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new HttpError(404, "not_found", `No route for ${req.method} ${req.path}`));
};

/**
 * The one place errors become responses (docs/ARCHITECTURE.md, "How a request moves"):
 * every error response carries the requestId; unexpected errors are logged and reported.
 */
export function errorHandler(telemetry: ServerTelemetry): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    const requestId = requestIdOf(req);
    let status = 500;
    let code: ErrorCode = "internal_error";
    let message = "Something went wrong. Quote the request ID if you contact support.";
    let fields: Record<string, string[]> | undefined;

    if (err instanceof HttpError) {
      ({ status, code, message, fields } = err);
    } else if (err instanceof ZodError) {
      status = 400;
      code = "validation_failed";
      message = "Some fields are invalid.";
      fields = z.flattenError(err).fieldErrors;
    } else if (isClientHttpError(err)) {
      // Body-parser and other http-errors (bad JSON, too large, bad charset): the client's fault.
      status = err.status;
      code = err.status === 413 ? "payload_too_large" : "validation_failed";
      message =
        err.status === 413
          ? "The request body is too large."
          : "The request body could not be read.";
    }

    if (status >= 500) {
      req.log.error({ err }, "unhandled error");
      const userId = sessionUser(res)?.id;
      telemetry.captureException(err, {
        requestId,
        path: req.path,
        method: req.method,
        ...(userId ? { userId } : {}),
      });
    }

    const body: ErrorResponse = {
      error: { code, message, requestId, ...(fields ? { fields } : {}) },
    };
    res.status(status).json(body);
  };
}

function isClientHttpError(err: unknown): err is { status: number } {
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof err.status === "number" &&
    err.status >= 400 &&
    err.status < 500 &&
    "expose" in err &&
    err.expose === true
  );
}
