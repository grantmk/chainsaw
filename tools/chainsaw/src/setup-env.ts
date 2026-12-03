import { randomBytes } from "node:crypto";

/**
 * Builds a development .env from .env.example: a fresh Better Auth secret and a Compose project
 * name unique to this app (so apps built from chainsaw never share a local database).
 */
export function renderDevEnv(
  example: string,
  slug: string,
  secret = randomBytes(32).toString("base64"),
): string {
  return example
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^COMPOSE_PROJECT_NAME=.*$/m, `COMPOSE_PROJECT_NAME=${slug}-dev`);
}
