/**
 * Example feature router: one file per feature under src/routes/, mounted in app.ts.
 * Pattern: requireSession → parse input with @chainsaw/shared schemas → query via Drizzle →
 * respond with a typed body from @chainsaw/shared. See docs/ARCHITECTURE.md "Adding a feature".
 */
import { Router } from "express";
import type { MeResponse } from "@chainsaw/shared";
import type { Auth } from "../auth.ts";
import { currentUser, requireSession } from "../session.ts";

export function meRouter(deps: { auth: Auth }): Router {
  const router = Router();
  router.get("/", requireSession(deps.auth), (_req, res) => {
    const user = currentUser(res);
    const body: MeResponse = {
      user: { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified },
    };
    res.json(body);
  });
  return router;
}
