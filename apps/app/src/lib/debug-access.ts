import { config } from "./config.ts";

/** The debug menu is always available outside production; in production only for admins. */
export function canOpenDebugMenu(user: { role?: string | null } | undefined | null): boolean {
  return config.appEnv !== "production" || user?.role === "admin";
}
