# Stack

This file is the single source of truth for what chainsaw uses. Each row links to the ADR that explains why.

**Status key:** ✅ Decided · 🟡 Proposed (default, still open to change) · ❓ Open (needs a decision)

## Overview

| Layer | Choice | Status | ADR |
| --- | --- | --- | --- |
| Language | TypeScript 6.0 (strict) everywhere; TypeScript 7 once typescript-eslint supports it | 🟡 | [0001](adr/0001-typescript-monorepo.md) |
| Repo | pnpm workspaces + Turborepo monorepo | 🟡 | [0001](adr/0001-typescript-monorepo.md) |
| App client (iOS, Android, Web) | Expo (React Native) + Expo Router | 🟡 | [0002](adr/0002-app-client-expo-plus-tauri.md) |
| App client (macOS, Windows) | Tauri 2 shell around the Expo web build (window-state, deep-link, single-instance, opener plugins); signs in with a bearer token | 🟡 | [0002](adr/0002-app-client-expo-plus-tauri.md), [0034](adr/0034-desktop-tauri-shell.md) |
| Delivery channels | App Store, Google Play, Mac App Store, Microsoft Store, signed Mac + Windows downloads from our website | ✅ | [0010](adr/0010-desktop-direct-distribution.md) |
| Desktop auto-update | Tauri updater, one feed per channel (direct builds + Windows Store; not Mac App Store) | ✅ | [0010](adr/0010-desktop-direct-distribution.md) |
| Desktop code signing | macOS: Developer ID + notarization (direct), App Store certs (store). Windows: Azure Artifact Signing or OV cert | ✅ | [0010](adr/0010-desktop-direct-distribution.md) |
| Backend runtime | Node.js 26 (Active LTS, pinned in `.nvmrc`) + Express 5 | ✅ | [0003](adr/0003-backend-express-postgres-drizzle.md) |
| Database | PostgreSQL + Drizzle ORM / drizzle-kit migrations | ✅ Postgres · 🟡 Drizzle | [0003](adr/0003-backend-express-postgres-drizzle.md) |
| API contract | REST + shared Zod schemas, OpenAPI generated from them | 🟡 | [0003](adr/0003-backend-express-postgres-drizzle.md) |
| Auth | Better Auth (self-hosted, stores data in our Postgres) | 🟡 | [0004](adr/0004-auth-better-auth.md) |
| Transactional email | Amazon SES (v2 API) + React Email templates | ✅ SES · 🟡 React Email | [0005](adr/0005-email-amazon-ses.md) |
| Analytics | PostHog (events, funnels, feature flags; session replay planned) via `packages/telemetry`: `posthog-node` on the server, `posthog-react-native` in the app (including its web build). US or EU region chosen per app in `chainsaw.config.ts`, which sets the ingestion host | ✅ | [0006](adr/0006-analytics-and-errors-posthog.md) |
| Error / crash tracking | PostHog Error Tracking only, behind a thin wrapper so Sentry could be added later | ✅ | [0006](adr/0006-analytics-and-errors-posthog.md) |
| Admin dashboard | **react-admin** (`ra-core`, MIT) + Shadcn Admin Kit; TanStack Query; talks only to our API; includes the Releases console | ✅ | [0007](adr/0007-admin-dashboard.md), [0024](adr/0024-react-admin.md), [0033](adr/0033-admin-dashboard-built.md), [0015](adr/0015-release-console-in-admin.md) |
| Marketing website | **WordPress** (+ MariaDB) on the public server, edited live; block theme + one must-use plugin in the repo (links to every destination, `/download`); `wp-admin` behind Cloudflare Access; locally in Docker (`pnpm site:up`) | ✅ | [0021](adr/0021-wordpress-marketing-site.md), [0035](adr/0035-marketing-site-built.md) |
| Search terms → articles | **Google Search Console API** (Search Analytics, Sitemaps, Site Verification) read by a service account, called as REST with our Zod schemas and **google-auth-library** for the token; the Assistant's Search terms step (`chainsaw search-terms`); Search Console's CSV export unzipped with **fflate** when there's no key | 🟡 | [0036](adr/0036-search-console-keywords.md), [0038](adr/0038-search-console-in-the-assistant.md) |
| Hosting | **One Linux server** (any provider; start at **4 vCPU / 8 GB**): staging + production + release controller + WordPress, deployed with **Kamal**; kamal-proxy for HTTPS/routing (Cloudflare origin certs) | ✅ | [0008](adr/0008-hosting.md), [0022](adr/0022-kamal-deploys.md) |
| Deploys | `chainsaw ship` builds images locally → our registry → **Kamal** deploys the same version to staging, then production; rollback with `kamal rollback` | ✅ | [0022](adr/0022-kamal-deploys.md) |
| Backups | **WAL-G** (continuous, point-in-time restore) + **docker-db-backup** (nightly portable dumps of Postgres and WordPress's MariaDB) + **rclone** (WordPress uploads), all to a private R2 bucket; provider snapshots; monthly restore drill | ✅ | [0025](adr/0025-backups-with-existing-tools.md) |
| Desktop downloads + update feeds | Public **Cloudflare R2** bucket on `downloads.<domain>`, one locked path per version (not on the VPS) | ✅ | [0010](adr/0010-desktop-direct-distribution.md), [0011](adr/0011-cloudflare-r2-instead-of-s3.md) |
| Environments | `development` on **your local machine** (any OS) → `staging` → `production` on **public server(s)** (any Linux server, any provider; one by default) | ✅ | [0013](adr/0013-environments-and-automatic-promotion.md), [0017](adr/0017-local-dev-and-builds-public-staging-prod.md) |
| Promotion | Automatic and **immediate**: build once, promote the same artifact; staging deploy + smoke tests, then straight to production; continuous health checks with automatic rollback; policy in `promotion.config.ts` | ✅ | [0013](adr/0013-environments-and-automatic-promotion.md), [0019](adr/0019-immediate-promotion-any-dev-os-any-server.md) |
| Agent skills | Curated SKILL.md skills (Matt Pocock, Expo, Playwright, Trail of Bits, WordPress, Superpowers, Anthropic) **referenced** in `package.json` at pinned commits, installed at kickoff by the `skills` CLI; chainsaw's own skills in `packages/agent-skills` | ✅ | [0026](adr/0026-agent-skills-referenced-and-pinned.md) |
| Setup GUI | **The Assistant** (`apps/assistant`, `pnpm assistant`): local-only Vite + React + shadcn/ui page with an Express 5 server on 127.0.0.1; edits `chainsaw.config.ts` with **magicast**; domain check over **RDAP**; embedded terminals with **xterm.js** + **node-pty** + **ws**, kept alive by **tmux** (Windows: **psmux** in PowerShell); each app's own GitHub repo made with the **GitHub CLI** (`gh`) and the person's own login | ✅ | [0027](adr/0027-assistant-local-setup-gui.md), [0028](adr/0028-assistant-terminals-tmux-wsl.md), [0029](adr/0029-native-windows-powershell-psmux.md), [0030](adr/0030-each-app-its-own-github-repo.md) |
| Provisioning | The Assistant's Provision step and `chainsaw provision`: ensure-steps (check, then apply) against Cloudflare, Hetzner and DigitalOcean with plain `fetch` + Zod, each change that costs money or touches the live domain approved on its exact terms; SSH with **ssh2** (the deploy key and the first-boot check); first boot by **cloud-init**; Pulumi later, if many dependent resources call for it | ✅ goal · 🟡 more steps to come | [0012](adr/0012-agent-driven-provisioning.md), [0047](adr/0047-provision-step-ensure-steps.md) |
| Secrets | One key store per computer, `~/.chainsaw/keys/` (movable into a Dropbox, OneDrive, iCloud Drive or Google Drive folder), with each app's own **age**-encrypted file, `<slug>.age`, through **age-encryption** (typage, age's own JavaScript, BSD-3-Clause); one age key per computer in the OS keychain (**@napi-rs/keyring**), with a recovery copy the owner keeps; pushed to the app's servers over SSH | ✅ | [0039](adr/0039-accounts-and-keys-in-the-assistant.md), [0042](adr/0042-keys-in-age-encrypted-file-per-app.md), [0043](adr/0043-central-key-store-per-computer.md) |
| Server catalogue | Hetzner and DigitalOcean price lists read live with the saved key (plain `fetch` + Zod); the choice saved as `hosting` in `chainsaw.config.ts` | ✅ | [0040](adr/0040-servers-step-live-catalogue.md) |
| Key checks | One read-only call per bootstrap key: AWS signed with **@smithy/signature-v4**, App Store Connect and Google tokens signed with **jose**, the rest plain `fetch` | ✅ | [0039](adr/0039-accounts-and-keys-in-the-assistant.md) |
| App content | **No content system.** Content is code; editable data lives in the same Postgres and gets admin pages | ✅ | [0023](adr/0023-one-database-no-content-system.md) |
| CI/CD | **Local:** `chainsaw ship` runs all tests and builds (any OS; macOS desktop builds need a Mac, the dev machine or a Mac build host over SSH; iOS on a Mac too; signing and store upload via fastlane; no Expo paid services). **Server:** the always-on release controller handles staging, production release, monitoring, rollback and OTA. No GitHub Actions, no CI server. Each dev OS is verified with `chainsaw platform-check` ([PLATFORMS.md](PLATFORMS.md)) | ✅ · 🟡 details | [0017](adr/0017-local-dev-and-builds-public-staging-prod.md), [0019](adr/0019-immediate-promotion-any-dev-os-any-server.md) |

## App client detail

| Concern | Choice | Notes |
| --- | --- | --- |
| Navigation | Expo Router (file-based) | Real URLs on web, deep links on mobile |
| Styling | React Native StyleSheet + a small theme from `chainsaw.config.ts` brand colours. NativeWind deferred: its Tailwind 4 version (v5) is still a preview and v4 predates RN 0.88 | Revisit when NativeWind v5 is stable |
| Server state | TanStack Query | Caching, retries, offline-friendly |
| Local state | Zustand | Only for state that isn't server state |
| Forms + validation | react-hook-form + the shared Zod schemas (add when the first real form needs it) | One schema validates on both client and server |
| Secure storage | expo-secure-store (native), httpOnly cookies (web/desktop) | Handled by the Better Auth Expo plugin |
| Icons and splash picture | One square picture in `assets/brand/` → **sharp** (Expo's icon, Android adaptive and themed layers, splash, favicon) + Tauri's `tauri icon` (desktop set); made by the Assistant's Look step or `chainsaw icons`; also the marketing site's logo and the admin's favicon | [0045](adr/0045-look-step-icons-from-one-picture.md) |
| Store screenshot frames | **react-mockframe** (MIT, devices drawn in CSS, no Apple artwork) rendered in headless Chromium by `chainsaw frame`, at each store's exact size on the brand colour | [0046](adr/0046-store-screenshots-in-device-frames.md) |
| Online/offline state | expo-network | The Better Auth Expo plugin loads it to refresh the session when the phone comes back online |
| Native builds + store upload | `expo prebuild` + Gradle / Xcode, **fastlane** (open source) for signing, TestFlight/App Store and Play uploads. No EAS, no Expo account | [0020](adr/0020-no-expo-paid-services.md) |
| OTA updates | `expo-updates` client + **xprem** (open source, MIT, self-hosted Expo Updates server) as a Kamal accessory; storage on R2; signed updates | Ships JS-only fixes to iOS/Android without store review ([0018](adr/0018-self-hosted-ota-updates.md)) |
| Push notifications | expo-notifications device tokens, sent directly to APNs/FCM (no Expo push service) | Optional module, see ROADMAP |
| In-app purchases | RevenueCat | Optional module, see ROADMAP |

## Backend detail

| Concern | Choice | Notes |
| --- | --- | --- |
| Validation | Zod (schemas in `packages/shared`) | `parseBody` / `parseQuery` / `parseParams` in route handlers (`apps/api/src/http.ts`); see the recipe in ARCHITECTURE.md |
| Logging | pino + pino-http (JSON in deployed environments, pino-pretty locally) | Every line carries `requestId` (and `userId` on signed-in routes); `requestId` also reaches library callbacks via AsyncLocalStorage |
| HTTP hardening | helmet (security headers), cors (only `WEB_ORIGINS`, with credentials) | |
| Config | Zod-validated env (`packages/config` → `env.ts`) | The app won't boot with missing or invalid config, and says which key is wrong |
| Background jobs | pg-boss (job queue that runs inside Postgres) | Avoids adding Redis until it's actually needed |
| Email | nodemailer: SMTP to Mailpit locally, SES v2 (`@aws-sdk/client-sesv2`) in staging/production; React Email templates | Bounces and complaints come back through SNS → webhook, verified with AWS's `sns-validator` |
| Testing | Vitest + Supertest against a real Postgres via Testcontainers (needs Docker) | No mocking the database |

## Quality + tooling

| Concern | Choice |
| --- | --- |
| Lint / format | ESLint (flat config in `eslint.config.ts`, typescript-eslint `strictTypeChecked`: no `any`, written or leaking from a library) + Prettier |
| Unit / integration tests | Vitest |
| Web / admin E2E | Playwright |
| Mobile E2E | Maestro |
| Development (local) | Docker Compose on your machine (macOS, Linux, or Windows natively in PowerShell with Docker Desktop, [0029](adr/0029-native-windows-powershell-psmux.md)): Postgres + Mailpit; tmux (psmux on Windows) for the Assistant's terminals; each project gets its own block of local ports, claimed under a lock (**proper-lockfile**) in `~/.chainsaw/ports.json`; the app's own named **Cloudflare Tunnel** (`dev.<domain>`, `dev-api.<domain>`) with **cloudflared** from the `cloudflared` npm package. On a phone: the development copy built with **expo-dev-client** and **Android Studio**'s SDK and bundled Java, opened over the cable (`adb reverse`), Wi-Fi or the tunnel from the Run step ([0044](adr/0044-development-copy-on-a-phone.md)). Staging/production are deployed with Kamal |
| Uptime | External uptime check on `/health` + disk/CPU/memory alerts |
| Secrets | `.env` files never committed; `.env.example` lists every key; staging/production secrets live in the app's age-encrypted keys file and are pushed to its servers at deploy time |

## Accounts this stack needs

Apple Developer Program, Google Play Console, Microsoft Partner Center, AWS (SES + SNS only), Cloudflare (DNS + R2), PostHog, GitHub, and a Linux server (any provider). See [PUBLISHING.md](PUBLISHING.md) for each one.
