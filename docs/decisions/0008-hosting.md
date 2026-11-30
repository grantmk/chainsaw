# 0008. Hosting

- **Status:** Open (proposed default below)
- **Date:** 2026-11-30

## Context
Need somewhere to run: the API + worker (Node container), PostgreSQL, and three static sites (web app, admin, marketing). Priorities: low ops burden for one person, staging + production environments, easy rollback, logs you can search, backups with point-in-time restore. Email (SES) is already on AWS.

## Proposed default
- **API + worker:** one Docker image, two processes, on a PaaS (**Railway** or **Render**; Fly.io also fine). All build from a Dockerfile, support staging/production, preview environments and log drains.
- **Postgres:** managed, with point-in-time restore. **Neon** is attractive because *branching* lets you copy production instantly to reproduce a bug (see [DEBUGGING](../DEBUGGING.md)). Otherwise use the PaaS's managed Postgres.
- **Static sites:** **Cloudflare Pages** (free, fast, preview URL per branch). DNS on Cloudflare too.
- Keep everything portable: a standard Dockerfile, `DATABASE_URL`, no provider-specific SDKs in app code.

## Alternatives
- **All-in on AWS** (ECS Fargate / Lightsail + RDS + S3/CloudFront): one cloud, one bill, keeps SES nearby. More setup and IAM to manage. Reasonable once an app has real traffic, or as an "infra as code" upgrade later.
- **Single VPS (Hetzner etc.) + Docker Compose / Coolify / Kamal:** cheapest, but you own patching, backups and uptime.

## To decide
- [ ] Provider for API + Postgres
- [ ] Region (near users and near the SES region)
- [ ] Log retention / search: is the host's log viewer enough, or add a log drain (e.g. Better Stack, Axiom)?
