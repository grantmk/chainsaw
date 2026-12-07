# 0019. Immediate promotion; any development OS; any Linux server

- **Status:** Accepted (content rollback and content approvals no longer apply, [0023](0023-one-database-no-content-system.md); Windows development is native, not WSL2, [0029](0029-native-windows-powershell-psmux.md))
- **Date:** 2026-12-02
- **Refines:**
  - [0013](0013-environments-and-automatic-promotion.md): removes soak windows and release trains
  - [0017](0017-local-dev-and-builds-public-staging-prod.md): drops the "local machine is a Mac" assumption
  - [0008](0008-hosting.md): the server provider is irrelevant

## Context
The owner settled three open questions:
1. **No waiting periods or release schedules.**
2. **The development machine's OS shouldn't matter** (it happens to be a Mac today).
3. **The server provider and region don't matter.**

There will also be a public web app (`app.<domain>`); the docs already include it.

## Decision

### 1. Staging → production immediately
- A candidate goes to **production as soon as staging is deployed and its smoke tests pass**. There are no soak windows, release trains or schedules.
- Safety moves to **after** release: production is monitored by the PostHog health check, with automatic halt/rollback:
  - API: previous image digest
  - web: previous build
  - OTA: remap the channel to the previous branch (xprem)
  - desktop: previous feed
  - content: previous release
  - stores: pause the phased/staged rollout
- Store-native rollouts stay on because they cost nothing to keep: Apple's phased release and Play's staged rollout.
- **Approvals still hold:** destructive migrations and large content removals wait for the owner.
- **Pause** still exists (Releases console / CLI), and is the way to hold a candidate in staging for manual testing.
- **Store binaries** are submitted when the native fingerprint changes. If a newer binary is shipped while an older one is still in review, the pipeline replaces the pending submission.

### 2. Any development OS
Development is Docker + Node, so it runs on macOS, Linux or Windows (via WSL2). `chainsaw ship` runs each build where it can:

| Build | Where |
| --- | --- |
| API image, web bundles, tests, Playwright | Any OS (Docker) |
| Windows desktop | Natively on Windows, or cross-compiled from macOS/Linux |
| Android | Any OS (local Gradle + fastlane) |
| iOS | A Mac (local Xcode + fastlane; no EAS, per [0020](0020-no-expo-paid-services.md)) |
| **macOS desktop** (App Store `.pkg`, notarized `.dmg`) and iOS Maestro tests | **A Mac** (Apple's tools only run on macOS). Locally if the dev machine is a Mac; otherwise a **Mac build host** that `chainsaw ship` reaches over SSH (any Mac you own or rent) |

### 3. Any Linux server
Staging and production run on **any Linux server with Docker and SSH**. If given a provider API key, `chainsaw provision` creates the server; otherwise you give it an existing server's address. Pick a region near your users. Provider choice is no longer an open decision.

## Consequences
- Changes reach users minutes after `chainsaw ship`. Bad releases are caught by monitoring and rolled back automatically rather than held in staging.
- Staging becomes a deploy-and-smoke-test gate and a place testers can look, not a holding area. Use **pause** when you want time to test by hand.
- `promotion.config.ts` shrinks to rollout steps, health thresholds, approvals and the pause switch.
- A Mac is still required *somewhere* for macOS desktop builds, but it doesn't have to be the development machine.
