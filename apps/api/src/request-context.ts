import { AsyncLocalStorage } from "node:async_hooks";
import type { Request, RequestHandler } from "express";

/**
 * Per-request context available anywhere in the call chain, including inside libraries that don't
 * pass the request along (e.g. Better Auth's email callbacks). Keeps requestId on every record.
 */
interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** pino-http's `req.id` (always a string here: we generate it, app.ts). */
export function requestIdOf(req: Request): string {
  return typeof req.id === "string" ? req.id : JSON.stringify(req.id);
}

export const requestContextMiddleware: RequestHandler = (req, _res, next) => {
  storage.run({ requestId: requestIdOf(req) }, next);
};

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
