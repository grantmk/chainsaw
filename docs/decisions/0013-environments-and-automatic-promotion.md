# 0013. Development, staging and production with automatic promotion

- **Status:** Accepted (deploys via Kamal, [0022](0022-kamal-deploys.md); content promotion dropped, [0023](0023-one-database-no-content-system.md); structure and automatic promotion; soak windows and release trains removed by [0019](0019-immediate-promotion-any-dev-os-any-server.md); EAS Update replaced by [0018](0018-self-hosted-ota-updates.md); EAS Build/Submit replaced by [0020](0020-no-expo-paid-services.md); the deployed `development` environment replaced by local development in [0017](0017-local-dev-and-builds-public-staging-prod.md); orchestration moved from GitHub Actions to our server by [0016](0016-ci-on-our-server.md)) · Proposed (default soak windows and train schedules). Content data promotion added by [0014](0014-content-data-promotion.md)
- **Date:** 2026-11-30
- **Extends:** [0008](0008-hosting.md) (staging-only → development + staging + production on the VPS). **Refines:** [0012](0012-agent-driven-provisioning.md) (how its production approval gates apply to the release pipeline)

## Context
The owner wants three deployed environments, development, staging and production, with **everything promoted automatically** from one to the next: server, web, mobile, desktop and store releases. Previously there was only local + staging + production, with a manual release checklist. Separately, ADR 0012 required explicit approval for production releases, which conflicts with fully automatic promotion.

## Decision
- **Four `APP_ENV` values:** `local`, `development`, `staging`, `production`. The three deployed ones are separate Docker Compose projects on the VPS, each with its own database, secrets, subdomains, PostHog project and EAS channel. Dev and staging web surfaces sit behind Cloudflare Access and are `noindex`.
- **Build once, promote the same artifact.** Runtime config (per-environment `/config.json`, channel-based config for EAS Update) makes the image, the web bundles and JS updates environment-agnostic. Where platforms bake the environment into binaries (mobile native, desktop), all variants are built from the same commit, and the production binary is promoted through the store's own tracks (TestFlight → App Store, Play internal → production).
- **Automatic gates:**
  - `main` → development: always
  - development → staging: smoke tests
  - staging → production: full E2E + soak window + release health check, delivered by a **scheduled release train** per target
- **Staged production rollouts with automatic halt/rollback:** EAS Update %, iOS phased release, Play staged rollout, API digest rollback, web symlink rollback, desktop feed revert. All are driven by one release health check that queries PostHog.
- **`promotion.config.ts` is the approval.** Merging a change to it is the human decision. Releases that follow it are pre-approved, so ADR 0012's production gates **don't** apply to pipeline promotions. They still apply to anything an agent does outside the pipeline, and to destructive migrations, which always wait for approval.
- Manual pause / promote-now / rollback / hotfix workflows exist, but gates are never skipped.

## Alternatives considered
- **Promote every green commit straight to production (continuous deployment):** simplest, but with soak windows a busy day of merges keeps resetting the clock, and store binaries can't ship per commit anyway. The release train gives continuous flow with predictable production releases.
- **Rebuild per environment:** easier configuration, but what reaches production isn't what was tested. Only accepted where the platform forces it (native/desktop variants), and even then from the same commit.
- **Manual production approval per release:** safer per release, but contradicts the goal. Health-checked staged rollouts with automatic rollback give most of the safety without a person in the loop.
- **A separate server for production:** better isolation, but against the single-VPS decision. The upgrade trigger in [0008](0008-hosting.md) covers it.

## Consequences
- Releases need no human action in the normal case. Your job becomes watching the pipeline, writing policy, and approving destructive migrations.
- **Three environments on one VPS need more RAM:** size the box around 4 vCPU / 8 GB. A runaway dev or staging container is contained by memory limits.
- **Store review is outside our control:** Apple/Google approval time adds latency to the binary train; the pipeline waits and then continues.
- Automated rollback only works if migrations are always backwards-compatible. The destructive-migration tag is enforced in CI.
- More provisioning per app (three sets of DNS, secrets, PostHog projects, OAuth redirect URIs), all automated by `chainsaw provision --env …`.
- Telemetry must include `APP_ENV` everywhere, and dev/staging email must enforce the recipient allowlist, so real people are never emailed from non-production.
