import { createHash, randomBytes } from "node:crypto";
import { applyPorts, type Ports } from "./ports.ts";

/**
 * Builds a development .env from .env.example: a fresh Better Auth secret, this folder's own block
 * of local ports (so several projects run at once) and a Compose project name unique to this
 * folder, so no two checkouts ever share a local database, even copies of the same app.
 */
export function renderDevEnv(
  example: string,
  project: { slug: string; root: string; ports: Ports },
  secret = randomBytes(32).toString("base64"),
): string {
  const env = example
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^COMPOSE_PROJECT_NAME=.*$/m, `COMPOSE_PROJECT_NAME=${composeName(project)}`);
  return applyPorts(env, project.ports);
}

/** `<slug>-dev-<hash of the folder path>`: the Docker project (and volume) prefix for one folder. */
export function composeName(project: { slug: string; root: string }): string {
  return `${project.slug}-dev-${createHash("sha256").update(project.root).digest("hex").slice(0, 6)}`;
}
