import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";
import type { Auth } from "./auth.ts";
import { HttpError } from "./errors.ts";

/**
 * Requires a signed-in user. Puts the user on `res.locals` and adds `userId` to every log line for
 * the rest of the request (docs/DEBUGGING.md: IDs that tie everything together).
 */
export function requireSession(auth: Auth): RequestHandler {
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
