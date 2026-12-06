// Who may talk to the Assistant: only this browser, on this machine (docs/adr/0027 "Security").
// The server can write files and run shells, so every HTTP request and WebSocket passes here.
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { RequestHandler } from "express";

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function cookieName(port: number): string {
  // Cookies aren't scoped by port, so two Assistants (two checkouts) need different names.
  return `chainsaw_assistant_${port}`;
}

export function allowedHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

export function allowedOrigins(port: number): string[] {
  return allowedHosts(port).map((host) => `http://${host}`);
}

function sameToken(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function cookieValue(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

export type Verdict = { ok: true } | { ok: false; status: 401 | 403; reason: string };

/**
 * The checks shared by HTTP and WebSocket upgrades:
 * - Host must be 127.0.0.1/localhost on our port (a DNS-rebinding page sends its own hostname).
 * - Origin, when required (writes, WebSockets) or present, must be ours.
 * - The session cookie must carry this launch's token.
 */
export function checkRequest(
  req: IncomingMessage,
  options: { port: number; token: string; requireOrigin: boolean },
): Verdict {
  if (!allowedHosts(options.port).includes(req.headers.host ?? "")) {
    return { ok: false, status: 403, reason: "wrong host" };
  }
  const origin = req.headers.origin;
  if (origin !== undefined || options.requireOrigin) {
    if (!allowedOrigins(options.port).includes(origin ?? "")) {
      return { ok: false, status: 403, reason: "wrong origin" };
    }
  }
  const cookie = cookieValue(req.headers.cookie, cookieName(options.port));
  if (cookie === undefined || !sameToken(cookie, options.token)) {
    return { ok: false, status: 401, reason: "missing or wrong token" };
  }
  return { ok: true };
}

const SAFE_METHODS = new Set(["GET", "HEAD"]);

/** Express middleware: exchanges `?token=` for a cookie once, then enforces checkRequest. */
export function guard(options: { port: number; token: string }): RequestHandler {
  return (req, res, next) => {
    if (!allowedHosts(options.port).includes(req.headers.host ?? "")) {
      res.status(403).type("text").send("The Assistant only answers on 127.0.0.1.");
      return;
    }
    const offered = req.query.token;
    if (req.method === "GET" && typeof offered === "string" && sameToken(offered, options.token)) {
      res.cookie(cookieName(options.port), options.token, {
        httpOnly: true,
        sameSite: "strict",
        path: "/",
      });
      // Drop the token from the address bar and history.
      res.redirect(302, req.path);
      return;
    }
    const verdict = checkRequest(req, {
      ...options,
      requireOrigin: !SAFE_METHODS.has(req.method),
    });
    if (!verdict.ok) {
      const message =
        verdict.status === 401
          ? "Open the Assistant with the link printed in your terminal (pnpm assistant)."
          : "Request refused.";
      res.status(verdict.status).type("text").send(message);
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Frame-Options", "DENY");
    next();
  };
}
