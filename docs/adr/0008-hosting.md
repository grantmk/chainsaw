# 0008. Hosting: a single VPS to start

- **Status:** Accepted (any provider, [0019](0019-immediate-promotion-any-dev-os-any-server.md); start at 4 vCPU / 8 GB, see STACK; backups now use existing tools, [0025](0025-backups-with-existing-tools.md); Caddy + hand-run Compose replaced by Kamal, [0022](0022-kamal-deploys.md); the server now hosts only staging + production + the release controller; development and builds are local, per [0017](0017-local-dev-and-builds-public-staging-prod.md). Deploy path via GitHub Actions/GHCR superseded by [0016](0016-ci-on-our-server.md)/[0017](0017-local-dev-and-builds-public-staging-prod.md); environments extended to development + staging + production by [0013](0013-environments-and-automatic-promotion.md); installer hosting amended by [0009](0009-windows-installers-on-s3.md); backup target changed from S3 to Cloudflare R2 by [0011](0011-cloudflare-r2-instead-of-s3.md))
- **Date:** 2026-11-30

## Context
Need somewhere to run the API + job worker (Node), PostgreSQL, and three static sites (web app, admin, marketing). One developer, early stage: costs should be low and predictable, and every moving part should be something you can SSH in and look at. Email (SES) and analytics (PostHog) are already external services, so the server only runs our own code and data.

## Decision
**Everything runs on one Linux VPS**, managed with **Docker Compose**, the same tool used for local dev.

| Piece | How it runs on the VPS |
| --- | --- |
| Reverse proxy + TLS | **Caddy** container: automatic HTTPS (Let's Encrypt), routes by subdomain, serves the static sites |
| API | `api` container (our Docker image) |
| Job worker | `worker` container (same image, different entrypoint) |
| Database | `postgres` container with its data on a named volume; **not exposed to the internet** (Docker network only) |
| Web app, admin, marketing site | Static files built in CI, copied to the VPS, served by Caddy |
| Desktop installers (Microsoft Store links) | Served by Caddy at a stable versioned URL (or GitHub Releases). **Amended by [0009](0009-windows-installers-on-s3.md) and [0011](0011-cloudflare-r2-instead-of-s3.md): hosted on Cloudflare R2 instead.** |
| Staging | A second Compose project on the same VPS (`staging` subdomains, its own database) |

**Deploys:** GitHub Actions builds the Docker image, tags it with the git sha, pushes it to GitHub Container Registry (GHCR), then SSHes in and runs migrations followed by `docker compose pull && docker compose up -d`. **Rollback** = redeploy the previous sha's image tag (migrations are backwards-compatible, per [0003](0003-backend-express-postgres-drizzle.md)).

**Backups (the DB is our responsibility now):**
- Nightly `pg_dump` from a backup container → compressed → uploaded **off the server** to S3 (same AWS account as SES), 30-day retention.
- The VPS provider's automatic snapshots switched on as a second layer.
- A restore drill (restore the latest dump into a scratch database and run a sanity check) is scripted and run monthly. An untested backup doesn't count.
- Upgrade path: continuous WAL archiving (pgBackRest or WAL-G to S3) for point-in-time restore, once losing up to a day of data is unacceptable.

**Hardening (scripted, part of the provisioning guide):**
- Non-root deploy user, SSH key login only, password + root login disabled.
- Firewall (ufw): only 22, 80, 443 open.
- Unattended security upgrades.
- Postgres reachable only from containers; for manual access, use an SSH tunnel.
- Secrets in a root-only `.env` on the server, written by the deploy workflow from GitHub secrets.

**Observability:**
- Container logs (pino JSON) with Docker log rotation; read with `docker compose logs api | jq` filtered by `requestId`.
- An external uptime check hits `/health` every minute and alerts by email/push.
- Basic disk/CPU/memory alerts (disk full is the most likely failure on one box).

**Provider:** any mainstream VPS host (e.g. Hetzner, DigitalOcean, Linode/Akamai, AWS Lightsail). Pick per app based on region (near users and the SES region) and price. Start around 2–4 vCPU / 4–8 GB RAM. DNS on Cloudflare.

## Alternatives considered
- **PaaS (Railway / Render / Fly) + managed Postgres (Neon etc.):** less ops work, but costs climb per service and per environment, and there's less visibility into the machine. Not needed to start.
- **All-in on AWS (ECS/RDS/CloudFront):** most scalable, most setup and IAM. Overkill at launch.
- **Kamal 2:** zero-downtime deploys and one-command rollback on a plain VPS. A good upgrade if the few seconds of restart during `compose up` become a problem.
- **Coolify / Dokku (self-hosted PaaS UI):** convenient, but another layer on the box to understand and debug.
- **CDN for static sites:** unnecessary at launch. Caddy serves them fine, and Cloudflare's proxy can be switched on in DNS for caching if needed.

## Consequences
- One predictable monthly bill, one machine to understand, and production looks like `docker compose` locally.
- **Single point of failure:** if the VPS goes down, everything goes down (API, web app, admin, site). Acceptable at this stage; the uptime check makes it visible fast.
- We own backups, OS patching and disk space. The scripts above make these routine, not optional.
- Staging shares the production machine: a runaway staging process can affect production. Containers get memory limits for this reason.
- Everything stays portable (Dockerfile, `DATABASE_URL`, no provider SDKs), so moving later is a migration, not a rewrite.

## When to revisit (upgrade triggers)
- Sustained high CPU/RAM, or the database needs more than the box can give → bigger VPS first, then move Postgres to its own server or a managed service.
- Downtime during deploys or outages starts costing users/money → Kamal or a second server behind a load balancer.
- Losing up to 24h of data becomes unacceptable → WAL archiving for point-in-time restore.
