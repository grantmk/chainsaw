# Architecture Decision Records

Each significant choice gets a short record: the context, the decision, what was rejected, and the consequences. The aim is that, months from now, you (or an agent) can see *why* without re-arguing it.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-typescript-monorepo.md) | TypeScript monorepo (pnpm + Turborepo) | Proposed |
| [0002](0002-app-client-expo-plus-tauri.md) | App client: Expo for mobile + web, Tauri for desktop stores | Proposed |
| [0003](0003-backend-express-postgres-drizzle.md) | Backend: Express + Postgres + Drizzle, REST with shared Zod schemas | Accepted (Express/Postgres), Proposed (Drizzle) |
| [0004](0004-auth-better-auth.md) | Auth: Better Auth | Proposed |
| [0005](0005-email-amazon-ses.md) | Email: Amazon SES + React Email | Accepted (SES) |
| [0006](0006-analytics-and-errors-posthog.md) | Analytics + error tracking: PostHog | Accepted (analytics), Proposed (errors) |
| [0007](0007-admin-dashboard.md) | Admin dashboard scope | Proposed (built on react-admin, 0024) |
| [0008](0008-hosting.md) | Hosting: a single VPS to start | Accepted (deploys via Kamal, 0022) |
| [0009](0009-windows-installers-on-s3.md) | Windows Store installers hosted on S3, not the VPS | Superseded by 0011 |
| [0010](0010-desktop-direct-distribution.md) | Desktop: store builds plus signed direct downloads, Tauri updater, one feed per channel | Accepted (hosting superseded by 0011) |
| [0011](0011-cloudflare-r2-instead-of-s3.md) | Cloudflare R2 instead of Amazon S3 for downloads and backups | Accepted |
| [0012](0012-agent-driven-provisioning.md) | Agent-driven provisioning from high-privilege bootstrap keys | Accepted (guardrails; where keys live, 0042; tooling replaced by 0047) |
| [0013](0013-environments-and-automatic-promotion.md) | Development, staging and production with automatic promotion | Accepted (refined by 0017, 0019, 0022, 0023) |
| [0014](0014-content-data-promotion.md) | Content data: authored in development, promoted as releases | Superseded by 0023 |
| [0015](0015-release-console-in-admin.md) | Release console in the admin dashboard | Proposed |
| [0016](0016-ci-on-our-server.md) | CI, builds and release orchestration on our own server (no GitHub Actions) | Superseded by 0017 |
| [0017](0017-local-dev-and-builds-public-staging-prod.md) | Development and builds on the local machine; staging and production on public server(s) | Accepted |
| [0018](0018-self-hosted-ota-updates.md) | OTA updates: self-hosted xprem instead of EAS Update | Accepted |
| [0019](0019-immediate-promotion-any-dev-os-any-server.md) | Immediate promotion; any development OS; any Linux server | Accepted |
| [0020](0020-no-expo-paid-services.md) | No Expo paid services: local native builds, fastlane for signing and upload | Accepted (fastlane proposed) |
| [0021](0021-wordpress-marketing-site.md) | Marketing site: WordPress instead of Astro | Accepted |
| [0022](0022-kamal-deploys.md) | Kamal deploys everything on the server (replaces Caddy + Compose) | Accepted |
| [0023](0023-one-database-no-content-system.md) | One database, no content system: content is code or admin-edited rows | Accepted |
| [0024](0024-react-admin.md) | Admin dashboard on react-admin + Shadcn Admin Kit | Accepted |
| [0025](0025-backups-with-existing-tools.md) | Backups with existing tools: WAL-G, docker-db-backup, rclone | Accepted |
| [0026](0026-agent-skills-referenced-and-pinned.md) | Agent skills: referenced and pinned, installed at kickoff | Accepted |
| [0027](0027-assistant-local-setup-gui.md) | The Assistant: a local web GUI from new app to shipped | Accepted |
| [0028](0028-assistant-terminals-tmux-wsl.md) | Assistant terminals: xterm.js + node-pty, kept alive by tmux; Windows through WSL2 | Accepted (Windows superseded by 0029) |
| [0029](0029-native-windows-powershell-psmux.md) | Native Windows development in PowerShell, with psmux for the Assistant's terminals | Accepted |
| [0030](0030-each-app-its-own-github-repo.md) | Each app gets its own GitHub repository at the start, made with the GitHub CLI | Accepted |
| [0031](0031-copied-template-with-ownership-split.md) | chainsaw stays a copied template; every path is template-owned or app-owned | Accepted |
| [0032](0032-app-open-before-sign-in.md) | The app opens without an account; sign-in is asked for only when a feature needs it | Accepted |
| [0033](0033-admin-dashboard-built.md) | Admin dashboard as built: our API for reads, Better Auth for actions | Accepted |
| [0034](0034-desktop-tauri-shell.md) | Desktop shell as built: Tauri around the web export, bearer-token sign-in | Accepted |
| [0035](0035-marketing-site-built.md) | Marketing site as built: a block theme and one small plugin, links from chainsaw.config.ts | Accepted (local), Proposed (deploy) |
| [0036](0036-search-console-keywords.md) | Google Search Console: the search terms that bring people to the site, as an article list | Accepted (connection, report), Proposed (drafting) |
| [0037](0037-owner-runs-everything-from-the-assistant.md) | The owner runs everything from the Assistant: buttons, not commands | Accepted |
| [0038](0038-search-console-in-the-assistant.md) | Search Console search terms in the Assistant, read with Google's newest fields (amends 0036) | Accepted |
| [0039](0039-accounts-and-keys-in-the-assistant.md) | Accounts and Keys in the Assistant: Infisical through its API, signed in with a machine identity kept in the OS keychain (amends 0012) | Accepted (where keys are kept: superseded by 0042) |
| [0040](0040-servers-step-live-catalogue.md) | The Servers step: a provider, a place and a size from the provider's live price list | Accepted |
| [0041](0041-shared-keys-across-apps.md) | Account-wide keys are kept once and shared by every app on the computer (amends 0039) | Superseded by 0042 |
| [0042](0042-keys-in-age-encrypted-file-per-app.md) | Each app's keys in its own age-encrypted file; one age key per computer is all apps share (supersedes 0041, and Infisical in 0039 and 0012) | Accepted (where: superseded by 0043) |
| [0043](0043-central-key-store-per-computer.md) | One central key store per computer, with a file per app, which can live in a synced folder (supersedes where 0042 kept the files) | Accepted |
| [0044](0044-development-copy-on-a-phone.md) | The app's development copy on a phone: over the cable, Wi-Fi or the app's own Cloudflare tunnel | Accepted |
| [0045](0045-look-step-icons-from-one-picture.md) | The Look step: every icon made from one picture and the brand colours | Accepted |
| [0046](0046-store-screenshots-in-device-frames.md) | Store screenshots in device frames: the app's agent takes them, `chainsaw frame` frames them | Accepted |
| [0047](0047-provision-step-ensure-steps.md) | Provision step: ensure-steps with approvals, not Pulumi (for now) | Accepted |

**Statuses:** Proposed → Accepted → (later) Superseded by NNNN. Don't edit an accepted decision's reasoning after the fact. If the decision changes, write a new ADR that supersedes it.

## Template

```markdown
# NNNN. Title

- **Status:** Proposed | Accepted | Superseded by NNNN
- **Date:** YYYY-MM-DD

## Context
What problem, what constraints.

## Decision
What we're doing.

## Alternatives considered
What else, and why not.

## Consequences
What gets easier, what gets harder, what to watch.
```
