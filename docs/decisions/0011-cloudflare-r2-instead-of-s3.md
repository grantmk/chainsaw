# 0011. Cloudflare R2 instead of Amazon S3 for all file storage

- **Status:** Accepted (more buckets since: `media` ([0023](0023-one-database-no-content-system.md)), xprem storage ([0018](0018-self-hosted-ota-updates.md)), Pulumi state ([0012](0012-agent-driven-provisioning.md)); tokens go to `chainsaw ship` and the server, not CI ([0017](0017-local-dev-and-builds-public-staging-prod.md)))
- **Date:** 2026-11-30
- **Supersedes:**
  - [0009](0009-windows-installers-on-s3.md) (the storage service only; the reasoning for keeping installers off the VPS still stands)
  - the S3 + CloudFront hosting in [0010](0010-desktop-direct-distribution.md)
  - the S3 backup target in [0008](0008-hosting.md)

## Context
Amazon S3 was used for two things:
1. **Database backups** (nightly `pg_dump`, off the server).
2. **Desktop downloads and update feeds** (`downloads.<domain>`: Mac DMGs, Windows installers that the Microsoft Store downloads on every install, and the Tauri updater's `latest.json` files), with CloudFront in front.

We want to avoid S3. Cloudflare already runs our DNS.

## Decision
Use **Cloudflare R2** for all file storage, as two buckets:

| Bucket | Access | Used for | Protection |
| --- | --- | --- | --- |
| `<app>-downloads` | **Public**, via custom domain `downloads.<domain>` (Cloudflare cache in front, no CloudFront) | Installers, DMGs, `updates/<channel>/latest.json` | **Bucket lock** (indefinite) on `mac/` and `windows/` prefixes, so a published version can't be overwritten or deleted. `updates/` stays writable, with a short cache lifetime via a Cache Rule |
| `<app>-backups` | **Private** (API token scoped to this bucket) | Nightly `pg_dump` files | Lifecycle rule deletes after 30 days; optional bucket lock (e.g. 7 days) so a compromised server can't wipe recent backups |

- R2 speaks the **S3 API**, so tooling is unchanged: `aws s3 cp --endpoint-url https://<account>.r2.cloudflarestorage.com`, `rclone`, `@aws-sdk/client-s3`, and later WAL-G/pgBackRest for point-in-time restore all work against R2.
- **Never use the `r2.dev` public URL in production.** It's rate-limited and meant for development. Always use the custom domain.
- CI and the VPS get separate, narrowly scoped R2 API tokens:
  - release workflow: write to `downloads` only
  - backup container: write to `backups` only
  - restore script: read from `backups` only

## Alternatives considered
- **Amazon S3 (+ CloudFront):** works, but we want to avoid it, and it charges for downloads (egress).
- **Backblaze B2 / Wasabi:** S3-compatible and cheap, but adds another vendor. R2 sits with the DNS we already use.
- **Serve from the VPS:** rejected in [0009](0009-windows-installers-on-s3.md) (an outage would break Microsoft Store installs). Backups on the same machine they protect aren't backups.

## Consequences
- **No download fees.** Installers and update checks cost nothing to serve, however popular the app gets.
- Cloudflare now holds DNS, downloads and backups. That's a concentration of risk: protect the Cloudflare account with hardware-key 2FA. Consider an occasional second backup copy elsewhere (e.g. the VPS provider's snapshots, already on).
- **AWS remains only for SES (+ SNS bounce notifications)**, per [0005](0005-email-amazon-ses.md). Cloudflare has an email-sending product, but it's new; revisit if dropping AWS entirely becomes a goal.
- Bucket-lock rules are effectively permanent for locked files. Only lock the versioned `mac/` and `windows/` prefixes, never `updates/`.
