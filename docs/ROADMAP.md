# Roadmap

How the template gets built, in order. Each phase ends with something that runs.

## Phase 0: Define the stack ✅
- [x] Stack, architecture, debugging, publishing docs and ADRs

## Phase 1: Monorepo skeleton
- [ ] pnpm workspaces + Turborepo, `.nvmrc`, shared tsconfig/lint/format
- [ ] `chainsaw.config.ts` (app identity)
- [ ] `infra/docker-compose.yml` (Postgres + Mailpit)
- [ ] `packages/config` env schema; `.env.example`
- [ ] Woodpecker CI on the server (`ops` Compose project): install, lint, typecheck, test on every push/PR; PR pipelines without secrets or Docker socket

## Phase 2: Backend core
- [ ] `apps/api`: Express 5, pino, requestId middleware, error middleware, `/health`
- [ ] `packages/db`: Drizzle schema (users etc.), migrations, seed
- [ ] Better Auth: email OTP, Sign in with Apple, Google; admin plugin
- [ ] `packages/emails` + SES sender; Mailpit locally; SNS bounce webhook
- [ ] pg-boss worker entrypoint
- [ ] Account deletion endpoint (store requirement)
- [ ] Integration tests against real Postgres

## Phase 3: App client
- [ ] `apps/app`: Expo + Expo Router + NativeWind + TanStack Query
- [ ] `packages/api-client` + `packages/shared` schemas
- [ ] Auth screens, settings, delete account, "please update" screen
- [ ] `packages/telemetry`: PostHog init/identify/reset, error capture, version tagging
- [ ] Hidden debug menu
- [ ] Runs on iOS simulator, Android emulator, web

## Phase 4: Desktop
- [ ] `apps/desktop`: Tauri 2 shell bundling the Expo web export
- [ ] Native menus, window state, deep links
- [ ] Four flavours via overlay configs: `mac-app-store`, `mac-direct`, `windows-store`, `windows-direct`
- [ ] `DISTRIBUTION_CHANNEL` build constant wired into telemetry and API headers
- [ ] Mac App Store sandbox entitlements; matching entitlements for `mac-direct`
- [ ] Tauri updater with one feed per channel; updater key generated and backed up
- [ ] Website `/download` page reading the `latest.json` feeds

## Phase 5: Admin + marketing site
- [ ] `apps/admin`: users table, user detail, impersonation, error lookup, generic table browser
- [ ] Admin **Releases** console ([ADR 0015](decisions/0015-release-console-in-admin.md)): cross-environment status, promote now / pause / rollback / approve / advance rollout through the release controller; release-manager role, 2FA + re-auth, audit log (after Phase 6b)
- [ ] Admin content editor + Publish content release (development only)
- [ ] `apps/site`: Astro landing page, privacy policy, terms, support page

## Phase 6: Release pipelines
- [ ] EAS Build/Submit/Update profiles + channels (development, staging, production)
- [ ] Desktop release pipelines: Mac build agent (App Store `.pkg` + Developer ID notarized `.dmg`), Windows cross-compile on the server (Store + direct `.exe`, signed with `jsign`), upload to R2, then publish update feeds
- [ ] Release controller service (`tools/chainsaw`, `ops` database): candidates, gates, soak, trains, approvals, rollbacks; CPU/memory caps and lower priority for CI containers
- [ ] VPS provisioning + hardening script (deploy user, SSH keys only, ufw, unattended upgrades, Docker)
- [ ] `docker-compose.prod.yml` + Caddyfile; development, staging and production Compose projects with memory limits; Cloudflare Access on dev/staging web
- [ ] Deploy step (release controller): build image on the server (sha tag/digest) → migrate → `compose up -d`; keep the last N images; rollback by digest
- [ ] Static site deploys (web app, admin, marketing) to the VPS
- [ ] R2 buckets (`downloads` public on `downloads.<domain>` with bucket locks on version folders; `backups` private with 30-day lifecycle) + scoped API tokens
- [ ] Nightly `pg_dump` → R2, provider snapshots on, restore-drill script
- [ ] External uptime check on `/health`; disk/CPU/memory alerts
- [ ] Source map + native symbol upload to PostHog
- [ ] `pnpm chainsaw:init` script for starting a new app

## Phase 6b: Automatic promotion ([ENVIRONMENTS.md](ENVIRONMENTS.md), [ADR 0013](decisions/0013-environments-and-automatic-promotion.md))
- [ ] Runtime config: per-environment `/config.json` for web; channel-based config for EAS Update; env-agnostic API image
- [ ] Build-once workflow on merge to `main`: image (sha/digest), web bundles, EAS update or fingerprint-triggered builds, desktop variants + production candidates
- [ ] Auto-deploy to development; smoke-test suite; auto-promote to staging
- [ ] Full Playwright + Maestro suites on staging; soak tracking
- [ ] `chainsaw release check`: PostHog-based release health check
- [ ] `promotion.config.ts` + release-train scheduler (server, mobile JS, binaries, desktop)
- [ ] Production rollouts: API digest rollback, web symlink switch, EAS Update %, iOS phased release, Play staged rollout, desktop feed publish/revert; automatic halt/rollback
- [ ] Manual workflows: pause, promote now, rollback, hotfix
- [ ] CI check that blocks untagged destructive migrations; approval step for tagged ones
- [ ] Non-production email recipient allowlist
- [ ] Content data ([ADR 0014](decisions/0014-content-data-promotion.md)):
  - `content` schema + DB roles (read-only for the API outside development, `content_importer`)
  - `chainsaw content release` / `apply` / `pull`
  - content R2 bucket + `media.<domain>`
  - admin content editor (development only)
  - content train + large-removal safety check

## Phase 7: Agent-driven provisioning ([PROVISIONING.md](PROVISIONING.md), [ADR 0012](decisions/0012-agent-driven-provisioning.md))
_Build alongside phases 2–6: each phase's infrastructure becomes a provisioning step as soon as it exists._
- [ ] Choose the secrets manager; define the bootstrap key list and the names they're stored under
- [ ] `tools/chainsaw` CLI skeleton: step model (needs / produces / kind / gate), plan vs apply, resume, audit log
- [ ] Pulumi project (state in R2) for Cloudflare, VPS, AWS SES/SNS/IAM, GitHub
- [ ] Ensure-steps: PostHog projects, EAS project + credentials, App Store Connect (bundle IDs, certs, profiles, metadata, TestFlight), Play (listing, tracks, data safety), Partner Center (submission updates)
- [ ] Human-step handling: exact instructions + drafted answers (privacy labels, data safety, content rating) + check through the API + resume
- [ ] Mint scoped credentials and sync to GitHub/EAS/VPS; post-setup "rotate these bootstrap keys" report
- [ ] Dry-run against a throwaway test app end to end

## Optional modules (add when an app needs them)
- Push notifications (expo-notifications + a backend sender)
- Payments: RevenueCat for in-app purchases on iOS/Android/Mac/Windows; Stripe for web. Apple/Google require their own in-app purchase systems for digital goods.
- File uploads (Cloudflare R2 + presigned URLs, via the S3-compatible API)
- i18n
- Realtime (WebSockets / SSE)

## Open decisions
| # | Question | Default if no decision |
| --- | --- | --- |
| 1 | Which VPS provider and region ([ADR 0008](decisions/0008-hosting.md)). The single-VPS approach itself is decided | Any mainstream host near your users and the SES region |
| 2 | ESLint + Prettier vs Biome | ESLint + Prettier (most compatible with Expo) |
| 3 | Is PostHog's native crash coverage enough, or add Sentry? ([ADR 0006](decisions/0006-analytics-and-errors-posthog.md)) | PostHog only; re-check after the first release |
| 4 | Is the Tauri desktop experience good enough, or does an app need truly native desktop? ([ADR 0002](decisions/0002-app-client-expo-plus-tauri.md)) | Tauri; decide per app |
| 5 | PostHog US vs EU cloud | Pick based on where most users are |
| 6 | Windows signing route: Azure Artifact Signing (needs an organization, or an individual in USA/Canada) or an OV certificate | Artifact Signing if eligible |
| 8 | Secrets manager for bootstrap keys ([ADR 0012](decisions/0012-agent-driven-provisioning.md)) | Infisical Cloud (open source, MIT); SOPS + age if you want no service at all |
| 9 | Pulumi (TypeScript) vs OpenTofu for infrastructure | Pulumi, to keep one language |
| 11 | Mac build agent: your own Mac, a dedicated Mac mini, or a cloud Mac ([ADR 0016](decisions/0016-ci-on-our-server.md)) | Your own Mac to start |
| 12 | Server size now that CI runs on it | At least 8 vCPU / 16 GB; consider a dedicated server |
| 10 | Soak windows and release-train schedules ([ADR 0013](decisions/0013-environments-and-automatic-promotion.md)) | Server/mobile JS daily after 2–4h soak; binaries + desktop weekly after 48h |
| 7 | Is there still a public **web app** (`app.<domain>`)? It's not in the delivery-channel list | Keep it until decided |
