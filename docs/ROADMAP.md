# Roadmap

How the template gets built, in order. Each phase ends with something that runs.

## Phase 0: Define the stack ✅
- [x] Stack, architecture, debugging, publishing docs and ADRs

## Phase 1: Monorepo skeleton
- [x] pnpm workspaces + Turborepo, `.nvmrc`, shared tsconfig/lint/format
- [x] `chainsaw.config.ts` (app identity, PostHog region), validated by `@chainsaw/config`
- [x] `infra/docker-compose.yml` (Postgres 18 + Mailpit), `pnpm services:up`
- [x] `packages/config` env schema; `.env.example`
- [x] `chainsaw ship` skeleton: preflight (clean, pushed, on `main`), clean worktree at the pushed commit, frozen install, format check, lint, typecheck, test (shared Turborepo cache)
- [ ] Optional `chainsaw watch` background service (ships when `main` moves)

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
- [ ] `apps/admin` on react-admin + Shadcn Admin Kit ([ADR 0024](decisions/0024-react-admin.md)): data provider (Zod), Better Auth auth provider (roles, 2FA, re-login), users table/detail, impersonation, error lookup, generic table browser; pattern for agent-added edit pages
- [ ] Admin **Releases** console ([ADR 0015](decisions/0015-release-console-in-admin.md)): cross-environment status, pause / rollback / approve / advance rollout through the release controller; release-manager role, 2FA + re-auth, audit log (after Phase 6b)
- [ ] `apps/site`: WordPress (+ MariaDB) deployed with Kamal, theme, minimal plugin list, hardening (Cloudflare Access on `wp-admin`, 2FA, auto-updates), backups to R2; pages: landing, privacy policy, terms, support, `/download` ([0021](decisions/0021-wordpress-marketing-site.md))

## Phase 6: Release pipelines
- [ ] Mobile builds in `chainsaw ship` ([ADR 0020](decisions/0020-no-expo-paid-services.md)): `expo prebuild` + Gradle/Xcode, fastlane signing + TestFlight/Play upload, temporary keychain, build-number tracking
- [ ] **xprem** OTA server ([0018](decisions/0018-self-hosted-ota-updates.md)): Kamal accessory, R2 storage, code-signing key from Infisical, dashboard behind Cloudflare Access; `chainsaw ship` publishes, the release controller remaps channels; end-to-end test (staging build → publish → receive → roll back)
- [ ] Desktop builds in `chainsaw ship` (Mac local or Mac build host over SSH): App Store `.pkg` + Developer ID notarized `.dmg`; Windows cross-compile (Store + direct `.exe`, signed with `jsign`); upload to R2 `candidates/`
- [ ] Release controller service on the public server (`tools/chainsaw`, `ops` database, private registry): candidates, staging deploy + smoke, immediate production release, monitoring, approvals, rollbacks
- [ ] VPS provisioning + hardening script (deploy user, SSH keys only, ufw, unattended upgrades, Docker)
- [ ] Kamal config ([ADR 0022](decisions/0022-kamal-deploys.md)): staging + production destinations, kamal-proxy with Cloudflare origin certs, accessories (Postgres, registry, release controller, xprem) named per environment, pre-deploy migration hook, Infisical secrets; Cloudflare Access on staging web
- [ ] Local development: Compose services, optional Cloudflare Tunnel, Mailpit; dev client pointed at the local API
- [ ] nginx images for the web app and admin, deployed by Kamal
- [ ] R2 buckets (`downloads` public on `downloads.<domain>` with bucket locks on version folders; `media` public on `media.<domain>`; `backups` private with 30-day lifecycle) + scoped API tokens
- [ ] Backups ([0025](decisions/0025-backups-with-existing-tools.md)): Postgres image with WAL-G → R2, docker-db-backup (Postgres + MariaDB dumps), rclone for WordPress uploads, R2 lifecycle rules, provider snapshots, monthly restore-drill script
- [ ] External uptime check on `/health`; disk/CPU/memory alerts
- [ ] Source map + native symbol upload to PostHog
- [ ] `pnpm chainsaw:init` script for starting a new app

## Phase 6b: Automatic promotion ([ENVIRONMENTS.md](ENVIRONMENTS.md), [ADR 0013](decisions/0013-environments-and-automatic-promotion.md))
- [ ] Runtime config: per-environment `/config.json` for web; channel-based config for OTA updates; env-agnostic API image
- [ ] Build-once in `chainsaw ship`: image (sha/digest, server architecture), web bundles, OTA update or fingerprint-triggered builds, desktop staging + production variants
- [ ] `chainsaw ship` uploads candidates; controller auto-deploys to staging and runs the smoke suite
- [ ] Full Playwright + Maestro suites in `chainsaw ship` (local simulators/emulators; Mac build host when the dev machine isn't a Mac)
- [ ] `chainsaw release check`: PostHog-based release health check
- [ ] `promotion.config.ts` (pause, rollout steps, health thresholds, approvals); continuous post-release health monitoring
- [ ] Production rollouts: `kamal rollback` (API, web, admin), OTA channel remap (xprem), iOS phased release, Play staged rollout, desktop feed publish/revert; automatic halt/rollback
- [ ] Manual controls: pause, rollback
- [ ] `chainsaw ship` check that blocks untagged destructive migrations; approval step for tagged ones
- [ ] Non-production email recipient allowlist

## Phase 7: Agent-driven provisioning ([PROVISIONING.md](PROVISIONING.md), [ADR 0012](decisions/0012-agent-driven-provisioning.md))
_Build alongside phases 2–6: each phase's infrastructure becomes a provisioning step as soon as it exists._
- [ ] Choose the secrets manager; define the bootstrap key list and the names they're stored under
- [ ] `tools/chainsaw` CLI skeleton: step model (needs / produces / kind / gate), plan vs apply, resume, audit log
- [ ] Pulumi project (state in R2) for Cloudflare, VPS, AWS SES/SNS/IAM, GitHub
- [ ] Ensure-steps: PostHog projects, iOS certificates/profiles + Android upload keystore, App Store Connect (bundle IDs, certs, profiles, metadata, TestFlight), Play (listing, tracks, data safety), Partner Center (submission updates)
- [ ] Human-step handling: exact instructions + drafted answers (privacy labels, data safety, content rating) + check through the API + resume
- [ ] Mint scoped credentials and sync to the server/local machine; post-setup "rotate these bootstrap keys" report
- [ ] Dry-run against a throwaway test app end to end

## Optional modules (add when an app needs them)
- Push notifications (expo-notifications device tokens + our backend sending directly to APNs/FCM; no Expo push service)
- Payments: RevenueCat for in-app purchases on iOS/Android/Mac/Windows; Stripe for web. Apple/Google require their own in-app purchase systems for digital goods.
- File uploads (Cloudflare R2 + presigned URLs, via the S3-compatible API)
- i18n
- Realtime (WebSockets / SSE)

## Open decisions
| # | Question | Default if no decision |
| --- | --- | --- |
| 1 | Is the Tauri desktop experience good enough, or does an app need truly native desktop? ([ADR 0002](decisions/0002-app-client-expo-plus-tauri.md)) | Tauri; decide per app |
| 2 | Windows signing route: Azure Artifact Signing (needs an organization, or an individual in USA/Canada) or an OV certificate | Artifact Signing if eligible |
| 3 | Secrets manager for bootstrap keys ([ADR 0012](decisions/0012-agent-driven-provisioning.md)) | Infisical Cloud (open source, MIT); SOPS + age if you want no service at all |
| 4 | Pulumi (TypeScript) vs OpenTofu for infrastructure | Pulumi, to keep one language |
