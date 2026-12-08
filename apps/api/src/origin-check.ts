import type { RequestHandler } from "express";
import { HttpError } from "./errors.ts";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF protection for our own cookie-authenticated routes. Browsers always send `Origin` on
 * state-changing requests, so a write from any other site is refused. Requests without `Origin`
 * (native apps, server-to-server) carry no ambient browser cookies and pass.
 * Better Auth's routes and webhooks have their own checks.
 */
export function requireTrustedOrigin(trustedOrigins: string[]): RequestHandler {
  const trusted = new Set(trustedOrigins);
  return (req, _res, next) => {
    const origin = req.get("origin");
    const exempt = req.path.startsWith("/auth/") || req.path.startsWith("/webhooks/");
    if (!SAFE.has(req.method) && origin && !exempt && !trusted.has(origin)) {
      throw new HttpError(403, "forbidden", "Requests from this origin are not allowed.");
    }
    next();
  };
}
