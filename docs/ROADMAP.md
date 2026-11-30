# Roadmap

How the template gets built, in order. Each phase ends with something that runs.

## Phase 0: Define the stack ✅
- [x] Stack, architecture, debugging, publishing docs and ADRs

## Phase 1: Monorepo skeleton
- [ ] pnpm workspaces + Turborepo, `.nvmrc`, shared tsconfig/lint/format
- [ ] `chainsaw.config.ts` (app identity)
- [ ] `infra/docker-compose.yml` (Postgres + Mailpit)
- [ ] `packages/config` env schema; `.env.example`
- [ ] GitHub Actions: install, lint, typecheck, test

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
- [ ] `apps/site`: Astro landing page, privacy policy, terms, support page

## Phase 6: Release pipelines
- [ ] EAS Build/Submit/Update profiles (development, preview, production)
- [ ] Desktop release workflows: macOS runner (App Store `.pkg` + Developer ID notarized `.dmg`), Windows runner (Store + direct signed `.exe`), upload to R2, then publish update feeds
- [ ] VPS provisioning + hardening script (deploy user, SSH keys only, ufw, unattended upgrades, Docker)
- [ ] `docker-compose.prod.yml` + Caddyfile; staging and production Compose projects
- [ ] Deploy workflow: build image → GHCR (sha tag) → SSH → migrate → `compose up -d`; rollback by sha
- [ ] Static site deploys (web app, admin, marketing) to the VPS
- [ ] R2 buckets (`downloads` public on `downloads.<domain>` with bucket locks on version folders; `backups` private with 30-day lifecycle) + scoped API tokens
- [ ] Nightly `pg_dump` → R2, provider snapshots on, restore-drill script
- [ ] External uptime check on `/health`; disk/CPU/memory alerts
- [ ] Source map + native symbol upload to PostHog
- [ ] `pnpm chainsaw:init` script for starting a new app
- [ ] An interactive setup guide for the human-only steps (store accounts, certificates, DNS, SES production access)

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
| 7 | Is there still a public **web app** (`app.<domain>`)? It's not in the delivery-channel list | Keep it until decided |
