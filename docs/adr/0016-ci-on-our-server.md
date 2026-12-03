# 0016. CI, builds and release orchestration on our own server (no GitHub Actions)

- **Status:** Superseded by [0017](0017-local-dev-and-builds-public-staging-prod.md) (builds and tests run on the local machine; only the release controller runs on the server). "No GitHub Actions" still stands
- **Date:** 2026-12-01
- **Supersedes:**
  - the GitHub Actions / GHCR deploy path in [0008](0008-hosting.md)
  - the macOS/Windows "runner" CI in [0010](0010-desktop-direct-distribution.md)
  - the GitHub Actions workflows / Environments in [0013](0013-environments-and-automatic-promotion.md)

## Context
Earlier ADRs used GitHub Actions to build, test, deploy and orchestrate promotion. The owner wants to avoid GitHub Actions, and we already run a whole server ([0008](0008-hosting.md)). GitHub stays as the git host only.

## Decision

### Everything runs on the server, in an `ops` Docker Compose project
| Piece | What it does |
| --- | --- |
| **Woodpecker CI** (open source, Apache 2.0): server + Linux agent | Runs pipelines (`.woodpecker/*.yaml`) on push, PR and cron: lint, typecheck, unit + integration tests, Playwright, Docker image builds, web bundles, Windows desktop builds. UI at `ci.<domain>` behind Cloudflare Access. Receives GitHub webhooks |
| **Release controller** (`tools/chainsaw`, TypeScript, with its own `ops` Postgres database) | The promotion engine: candidates, gate results, soak timers, release trains, staged rollouts, approvals, rollbacks. It triggers Woodpecker pipelines for heavy work and runs deploy steps itself |
| **Local images, no registry** | Images are built on the server where they run. "Promote the same artifact" = deploy the same image digest to the next Compose project. The last N images are kept for rollback. No GHCR |
| **Secrets** | Pipelines and the controller read secrets from Infisical with machine identities (`infisical run`). No GitHub secrets |

### What runs where
| Job | Runs on |
| --- | --- |
| Lint, tests, Playwright, API image, web/admin/site bundles, content releases | The server (Woodpecker Linux agent) |
| Windows desktop builds (both flavours) | The server: Tauri's Windows cross-compilation (NSIS on Linux, `cargo-xwin`), signed with `jsign` via Azure Artifact Signing or the OV certificate. **Tauri marks cross-compiling as experimental:** if it misbehaves, add a Windows VM agent |
| iOS + Android builds, store submission, OTA updates | **EAS** (Expo's cloud; this is EAS, not GitHub Actions). Android could also be built on the server with `eas build --local` |
| **macOS desktop builds** (App Store `.pkg`, notarized `.dmg`) and iOS/Android Maestro E2E | **A Mac connected to the server as a Woodpecker agent.** Apple's signing, notarization and packaging tools only run on macOS, and its SDK license requires Apple hardware, so the server can't do this. Options: your own Mac, a dedicated Mac mini, or a rented cloud Mac (some providers have APIs, so it can be provisioned; Apple's license imposes a 24-hour minimum rental) |

### Keep production safe while CI runs next to it
- CI containers get **CPU and memory caps and lower CPU priority** than production, so a build can slow down but never starve production.
- **Untrusted code never gets power:** pipelines for pull requests run with no secrets and no Docker socket. Only the release controller, running trusted code from `main`, can deploy. Image builds use rootless BuildKit, not the host Docker socket.
- Size the server for it: at least **8 vCPU / 16 GB**. A cheap **dedicated (bare-metal) server** is worth considering now, because Rust/Tauri builds are CPU-heavy.

### The admin Releases console talks to the controller
The production admin calls the production API, which talks to the release controller over the internal Docker network with a service token ([0015](0015-release-console-in-admin.md)). **No GitHub token lives on the production API.** Approvals are records in the `ops` database, and Woodpecker's UI is for logs.

## Alternatives considered
- **GitHub Actions:** rejected by the owner. It also put a release-capable GitHub token on the production API.
- **Our own job runner only (no Woodpecker), e.g. pg-boss workers:** fewer moving parts, but we'd rebuild logs, agents, retries, caching and a UI. Woodpecker is small (a Go binary) and does this already.
- **Forgejo + Forgejo Actions:** self-hosts git too. Worth it only if leaving GitHub entirely; Woodpecker works with both, so this can change later.
- **Jenkins:** too heavy. **Drone:** license changed. **Buildkite:** proprietary SaaS.
- **Dagger** (pipelines as TypeScript, runnable anywhere): attractive for keeping pipeline logic in TypeScript. Could be used *inside* Woodpecker steps later. Not needed to start.

## Consequences
- No CI bills or minute limits, and builds sit next to the deploy target (fast, no registry).
- CI and production share one machine. Resource caps and the PR/trusted split are mandatory, not optional.
- A Mac must exist somewhere for macOS desktop builds, which is the only build that can't run on the server. If it's offline, the macOS desktop track waits; other tracks continue.
- Woodpecker needs a GitHub OAuth app for login and webhooks. Creating it is a human step (no API); the agent gives exact values.
- The `ops` database (release history, approvals) is backed up with the rest.
