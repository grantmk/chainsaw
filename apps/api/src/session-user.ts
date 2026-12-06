import type { ServerResponse } from "node:http";

/** The signed-in user, as requireSession stores it. */
export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
  role?: string | null | undefined;
}

// Kept here, not on `res.locals`: Express types `res.locals` as `Record<string, any>`, which turns
// every read into `any` (docs/DEBUGGING.md "Known gotchas").
const users = new WeakMap<ServerResponse, SessionUser>();

export function setSessionUser(res: ServerResponse, user: SessionUser): void {
  users.set(res, user);
}

/** The signed-in user if requireSession ran for this response (error reports and the request log line use it; Express's Response is a ServerResponse). */
export function sessionUser(res: ServerResponse): SessionUser | undefined {
  return users.get(res);
}
