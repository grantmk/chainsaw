# 0009. Windows Store installers hosted on S3, not the VPS

- **Status:** Superseded by [0011](0011-cloudflare-r2-instead-of-s3.md) (storage moved from S3 to Cloudflare R2; "not on the VPS" still stands). Originally amended [0008](0008-hosting.md); extended by [0010](0010-desktop-direct-distribution.md)
- **Date:** 2026-11-30

## Context
The Microsoft Store doesn't host EXE/MSI installers. The Store listing points at an HTTPS URL we provide, and the Store downloads the installer from that URL **every time a user installs**. Each submitted URL must keep serving the exact same file (a new version means a new URL and a resubmission).

[0008](0008-hosting.md) put installers on the VPS behind Caddy. That ties Store installs to the uptime of a single server, and puts release files into the VPS's deploy and backup scope. GitHub Releases was the listed fallback, but release files in a **private** repo need authentication to download, so the Store can't fetch them.

## Decision
Host Windows installers in an **S3 bucket** (the AWS account already used for SES and backups):
- Path per version, never overwritten: `s3://<bucket>/windows/<version>/<App>_<version>_x64-setup.exe`
- The objects are publicly readable; the bucket is **not** listable. Turn on S3 Object Lock or versioning so a published file can't be accidentally replaced.
- The desktop release workflow uploads the signed installer, then prints the URL to paste into Partner Center (or submits it via the Store API).
- Optional: put it behind a custom domain (`downloads.<domain>`) through CloudFront, so the URL doesn't expose the bucket name and can be moved later.

## Alternatives considered
- **Caddy on the VPS:** a single point of failure for Store installs; rejected.
- **GitHub Releases:** fine for a public repo, unusable for a private one. Acceptable per app if the repo is public.
- **Cloudflare R2:** no download (egress) fees, a good switch if download volume grows. S3 is chosen first only because AWS is already set up.

## Consequences
- Store installs keep working even when the VPS is down or mid-deploy.
- One more bucket to set up per app (scripted in the setup guide).
- Old installer versions stay in the bucket forever (they're small); never delete one that's still referenced by a Store submission.
