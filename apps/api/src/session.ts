import type { RequestHandler, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import type { Auth } from "./auth.ts";
import { HttpError } from "./errors.ts";

/**
 * Requires a signed-in user. Puts the user on `res.locals` and adds `userId` to every log line for
 * the rest of the request (docs/DEBUGGING.md: IDs that tie everything together).
 */
export function requireSession(auth: Pick<Auth, "api">): RequestHandler {
  return async (req, res, next) => {
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!session) {
      throw new HttpError(401, "unauthorized", "Sign in to continue.");
    }
    res.locals.user = session.user;
    res.locals.userId = session.user.id;
    req.log = req.log.child({ userId: session.user.id });
    next();
  };
}

/** Use after requireSession: `router.get("/x", requireSession(auth), requireRole("admin"), handler)`. */
export function requireRole(...roles: string[]): RequestHandler {
  return (_req, res, next) => {
    const role = res.locals.user?.role ?? "user";
    if (!roles.includes(role)) {
      throw new HttpError(403, "forbidden", "You don't have permission to do that.");
    }
    next();
  };
}

/** The signed-in user inside a handler behind requireSession. */
export function currentUser(res: Response) {
  const user = res.locals.user;
  if (!user) throw new Error("currentUser() used on a route without requireSession");
  return user;
}
