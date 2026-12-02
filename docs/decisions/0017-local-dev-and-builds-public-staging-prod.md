# 0017. Development and builds on the local machine; staging and production on public server(s)

- **Status:** Accepted (server deploys via Kamal, [0022](0022-kamal-deploys.md); content authoring and content releases removed, [0023](0023-one-database-no-content-system.md); Mac assumption relaxed and soak/trains removed by [0019](0019-immediate-promotion-any-dev-os-any-server.md); EAS Update replaced by [0018](0018-self-hosted-ota-updates.md); EAS Build/Submit replaced by [0020](0020-no-expo-paid-services.md)) · Proposed (`chainsaw ship` details, Cloudflare Tunnel for dev, private registry)
- **Date:** 2026-12-01
- **Supersedes:**
  - [0016](0016-ci-on-our-server.md)'s "run CI and builds on the server" (Woodpecker, server Linux agent, Mac build agent). GitHub Actions stays out.
  - the deployed `development` environment in [0013](0013-environments-and-automatic-promotion.md)
  - the "all environments on the VPS" part of [0008](0008-hosting.md)

## Context
The repo lives on the owner's **local machine** (assumed to be a **Mac**: required for macOS builds, and convenient for iOS). The owner's model:
- **Development always runs on the local machine.**
- **Staging and production run on public server(s).**
- Everything that can run locally (tests, builds, provisioning, content authoring) does.

Earlier ADRs put a deployed development environment and all CI on the server. That's unnecessary when the local machine is the development environment and can build every artifact natively.

## Decision

### Where everything runs
| | **Local machine (Mac)** | **Public server(s)** |
| --- | --- | --- |
| Environments | `development` | `staging`, `production` |
| Runs | Full stack in Docker Compose (Postgres, Mailpit, API, worker); web/admin/site dev servers; Expo dev client; `tauri dev`; content authoring in the local admin; provisioning (`chainsaw provision`) | Caddy, per-environment Compose projects (API, worker, Postgres, static sites), backups, and the always-on **release controller** in an `ops` project |
| Builds + tests | **All of them**: lint, typecheck, unit/integration tests, Playwright, Maestro (iOS simulator + Android emulator), API image, web bundles, macOS desktop (native), Windows desktop (cross-compiled), and optionally iOS/Android via `eas build --local` | None |
| Why there | The local machine can build everything, including Apple's macOS-only steps | Promotion, soak timers, release trains, health checks and **automatic rollback must run even when your laptop is closed** |

`APP_ENV` now has three values: `development` (local), `staging`, `production`. The separate `local` value is gone.

### `chainsaw ship`: the local pipeline
Run by you or an agent after merging to `main`. Optionally runs automatically: `chainsaw watch` is a background service on the Mac that ships when `main` moves.
1. Refuses uncommitted or unpushed work. It builds from a **clean `git worktree` at the pushed commit**, never your working copy, so artifacts are reproducible and match git.
2. Runs every check: lint, typecheck, unit + integration tests against Postgres in Docker, Playwright, Maestro on simulators/emulators. Turborepo caching keeps re-runs fast.
3. Builds every artifact once. Linux images build inside Docker for the server's architecture.
4. Uploads the candidate:
   - API image → the server's private registry (by digest)
   - web bundles → the release controller
   - desktop installers → R2 `candidates/`
   - mobile → EAS Update / EAS Build (cloud or local)
5. Registers the candidate with the **release controller**, which deploys it to **staging** automatically. From then on everything is server-side.

### The release controller (on the server)
Unchanged in role from [0013](0013-environments-and-automatic-promotion.md)/[0015](0015-release-console-in-admin.md):
- deploys to staging, runs staging smoke tests, tracks soak windows
- runs the release trains, the PostHog health check and staged rollouts, and rolls back automatically
- holds approvals
- serves the admin **Releases** console

It runs in the always-on `ops` Compose project with its own database, plus a private Docker registry (open-source Distribution).

Heavy E2E suites (Maestro) run on the local machine before shipping, not on the server. Staging gates are smoke tests, soak and the health check.

### Development extras
- **Mailpit** catches all development email: no SES in development, so no allowlist is needed there. Staging keeps the SES recipient allowlist.
- **Optional Cloudflare Tunnel** (`api.dev.<domain>` → your machine) for when development needs a public HTTPS URL: phones off your network, OAuth redirect URIs, SES/SNS webhooks. Web pages through the tunnel sit behind Cloudflare Access.
- **Content** is authored in the local admin; **Publish content release** uploads to R2 and the controller takes it to staging → production ([0014](0014-content-data-promotion.md)).

### Servers
- Default: **one public server** hosts staging + production + `ops`. This keeps [0008](0008-hosting.md)'s single-server start. It's lighter now that development and CI are off it: 4 vCPU / 8 GB is enough.
- Staging and production can be split onto separate servers later by changing the environment → host mapping in `chainsaw.config.ts`. The Compose projects are portable. If split, `ops` lives with production.

## Alternatives considered
- **Run promotion from the local machine too:** no server-side controller, but trains, soak, health checks and rollback would stop whenever the laptop sleeps. Rejected for staging → production.
- **CI on the server ([0016](0016-ci-on-our-server.md)):** works, but duplicates what the local machine already does, needs a separate Mac agent anyway, and loads the production box. Superseded.
- **A deployed development environment:** useful for teams; for one person (plus agents) on one machine, local development is faster and cheaper. The Cloudflare Tunnel covers the "needs a public URL" cases.

## Consequences
- **The local machine is now part of the release path.** If it's off, nothing new ships, but staging and production keep running, promoting already-shipped candidates and rolling back on their own.
- It holds signing credentials and can start releases: FileVault, a strong login, and hardware-key 2FA on the accounts matter more.
- Builds are only as clean as the build environment. The clean-worktree rule plus Docker for Linux images handle most of it; keep the Mac's toolchain versions pinned (`.nvmrc`, `rust-toolchain.toml`, Xcode version noted in docs).
- Windows cross-compilation from macOS is experimental in Tauri; the fallback is a Windows VM on the Mac.
- The server needs less capacity, and there is no Woodpecker to run.
