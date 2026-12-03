import { AsyncLocalStorage } from "node:async_hooks";
import type { RequestHandler } from "express";

/**
 * Per-request context available anywhere in the call chain, including inside libraries that don't
 * pass the request along (e.g. Better Auth's email callbacks). Keeps requestId on every record.
 */
interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export const requestContextMiddleware: RequestHandler = (req, _res, next) => {
  storage.run({ requestId: String(req.id) }, next);
};

export function currentRequestId(): string | undefined {
  return storage.getStore()?.requestId;
}
