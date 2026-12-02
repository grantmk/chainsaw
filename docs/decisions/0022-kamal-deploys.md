# 0022. Kamal deploys everything on the server (replaces Caddy + hand-run Compose)

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** Caddy and the hand-managed Docker Compose deploys in [0008](0008-hosting.md), [0013](0013-environments-and-automatic-promotion.md), [0017](0017-local-dev-and-builds-public-staging-prod.md); the web "symlink switch"

## Context
The release controller was going to deploy, health-check and roll back containers itself. That's a solved problem. Per "don't rebuild the wheel", use **[Kamal](https://kamal-deploy.org)** (MIT, v2.x), checked in depth on 2026-12-02.

## Decision
- **Kamal deploys every server-side service**, with one destination per environment (`-d staging`, `-d production`). `chainsaw ship` builds the images and pushes them to our registry. Kamal then deploys **that version** with `kamal deploy -d <env> --skip-push --version <sha>`, so nothing is rebuilt.
- **kamal-proxy is the front door** (replaces Caddy): it handles TLS, routes subdomains, and switches to the new container only once it's healthy.
  - **TLS:** we use **Cloudflare origin certificates** (Kamal's custom-certificate option), because Let's Encrypt behind Cloudflare's proxy is unverified.
- **What runs where:**

| What | How Kamal runs it |
| --- | --- |
| API + worker | App roles from one image (`web` behind the proxy, `worker` with its own command) |
| Web app + admin | **Small nginx images that contain the built static files**, so they deploy and roll back exactly like the API. Per-environment `/config.json` is mounted |
| Marketing site | WordPress + MariaDB ([0021](0021-wordpress-marketing-site.md)) |
| Postgres, xprem, registry, release controller | Kamal "accessories", with **names per environment** to avoid clashes |

- **Migrations:** a Kamal `pre-deploy` hook runs migrations once, on one container, before traffic switches. It's skipped on rollback.
- **Rollback:** `kamal rollback <version> -d <env>`, using the last 5 kept containers. The release controller first checks that the version is still kept, because Kamal exits "successfully" when asked to roll back to a version it no longer has.
- **Secrets:** `.kamal/secrets` pulls from Infisical with `$(infisical secrets get … --plain)` (no plugin needed).
- **Registry:** our own registry on the server, set up as a normal registry with a login. Kamal's "localhost registry" mode doesn't fit our setup.
- **Exact image check:** Kamal tracks versions by tag, so the controller checks that the deployed image matches the image hash `chainsaw ship` registered.
- **Built outside Kamal:** images must carry the `service` label Kamal expects. `chainsaw ship` adds it.

## What the release controller still does (glue only)
1. Call `kamal deploy` for staging.
2. Run smoke tests.
3. Call `kamal deploy` for production.
4. Watch PostHog.
5. Call `kamal rollback` on an error spike.
6. Handle pause, approvals and the audit log.

## Alternatives considered
- **Coolify:** a full self-hosted platform with a web UI, but heavy, and it takes over the server. Our Releases page already covers the UI.
- **Plain Docker Compose + Caddy + our own switch/rollback code:** that's the wheel we'd be rebuilding.

## Consequences
- **Staging and production share one Docker network on a single server.** Staging containers could reach production Postgres by name; only separate database passwords keep them apart. Acceptable to start. Moving production to its own server (a config change) removes the risk.
- Only one deploy can run at a time per environment (Kamal's lock). Rollbacks wait for it (`--lock-wait`).
- No more Caddy, Caddyfile or symlink switching.
- Staging and production logs: `kamal app logs -d <env>`.
