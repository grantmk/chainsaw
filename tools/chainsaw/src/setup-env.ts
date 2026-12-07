import { randomBytes } from "node:crypto";
import { applyPorts, PORT_DEFAULTS, type Ports } from "./ports.ts";

/**
 * Builds a development .env from .env.example: a fresh Better Auth secret, a Compose project
 * name unique to this app (so apps built from chainsaw never share a local database) and this
 * project's own block of local ports (so several can run at once). Folders on blocks above 0 also
 * get their own Compose project, so two checkouts of the same app don't share a database either.
 */
export function renderDevEnv(
  example: string,
  slug: string,
  ports: Ports,
  secret = randomBytes(32).toString("base64"),
): string {
  const env = example
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^COMPOSE_PROJECT_NAME=.*$/m, `COMPOSE_PROJECT_NAME=${composeName(slug, ports)}`);
  return applyPorts(env, ports);
}

function composeName(slug: string, ports: Ports): string {
  const block = ports.PORT - PORT_DEFAULTS.PORT;
  return block === 0 ? `${slug}-dev` : `${slug}-dev-${block}`;
}
