import type { RequestHandler, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import type { Auth } from "./auth.ts";
import { HttpError } from "./errors.ts";
import { sessionUser, setSessionUser, type SessionUser } from "./session-user.ts";

/**
 * Requires a signed-in user. Stores the user for currentUser() and adds `userId` to every log line for
 * the rest of the request (docs/DEBUGGING.md: IDs that tie everything together).
 */
export function requireSession(auth: Pick<Auth, "api">): RequestHandler {
  return async (req, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      throw new HttpError(401, "unauthorized", "Sign in to continue.");
    }
    setSessionUser(res, session.user);
    req.log = req.log.child({ userId: session.user.id });
    next();
  };
}

/** Use after requireSession: `router.get("/x", requireSession(auth), requireRole("admin"), handler)`. */
export function requireRole(...roles: string[]): RequestHandler {
  return (_req, res, next) => {
    const role = sessionUser(res)?.role ?? "user";
    if (!roles.includes(role)) {
      throw new HttpError(403, "forbidden", "You don't have permission to do that.");
    }
    next();
  };
}

/** The signed-in user inside a handler behind requireSession. */
export function currentUser(res: Response): SessionUser {
  const user = sessionUser(res);
  if (!user) throw new Error("currentUser() used on a route without requireSession");
  return user;
}
