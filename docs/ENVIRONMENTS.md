# Environments and promotion

Every change moves **local → development → staging → production**. Promotion between deployed environments is **automatic**, driven by tests, health checks and a committed promotion policy. Decision record: [ADR 0013](decisions/0013-environments-and-automatic-promotion.md).

## The environments

| Env (`APP_ENV`) | Purpose | Gets | Who uses it | Data |
| --- | --- | --- | --- | --- |
| `local` | Your machine | Whatever you're working on | You | Docker Postgres, synthetic seeds, Mailpit |
| `development` | Integration: "does main work when deployed?" | **Every merge to `main`**, within minutes | You, agents, automated smoke tests | Synthetic seeds, reset freely |
| `staging` | Release candidates: production-like, full test suites, soak time | Every development build that passes its gates | You, internal testers (TestFlight internal, Play internal track) | Synthetic data at realistic volume. **Never real user data** |
| `production` | Real users | Staging candidates that pass gates + soak, via the release train | Everyone | Real data, backed up |

All three deployed environments run on the single VPS ([ADR 0008](decisions/0008-hosting.md)) as separate Docker Compose projects with memory limits. They use separate databases, separate secrets and separate subdomains:

| | development | staging | production |
| --- | --- | --- | --- |
| API | `api.dev.<domain>` | `api.staging.<domain>` | `api.<domain>` |
| Web app | `app.dev.<domain>` | `app.staging.<domain>` | `app.<domain>` |
| Admin | `admin.dev.<domain>` | `admin.staging.<domain>` | `admin.<domain>` |
| Marketing site | `dev.<domain>` | `staging.<domain>` | `<domain>` |
| Web access | Cloudflare Access (you only), `noindex` | Cloudflare Access (you + testers), `noindex` | Public |

## Principle: build once, promote the same thing

What gets tested in staging should be **exactly** what reaches production, not a rebuild that might differ. Environment-specific values (API URL, PostHog key, etc.) are therefore supplied **at runtime** wherever possible. Where a platform bakes the environment into the binary, every environment's variant is built **from the same commit at the same time**.

| Artifact | Built | How it's promoted |
| --- | --- | --- |
| API + worker | One Docker image per commit (tagged by git sha, pinned by digest) | The same image digest is deployed to each environment in turn; each environment runs its own migrations |
| Web app, admin, marketing site | One static bundle per commit | Copied into the next environment's release folder. Env config comes from a per-environment `/config.json` served by Caddy. Rollback = switch the `current` symlink back |
| Mobile, JS-only change | One **EAS Update** per commit (same native fingerprint) | The *same* update group is republished from the `development` → `staging` → `production` branches. Runtime config is chosen by the binary's channel |
| Mobile, native change | All three profiles built from the same commit: `development` (dev client, `.dev` bundle ID), `staging` (internal distribution, `.staging` bundle ID), `production` | The dev/staging variants are installed by testers. The **production binary** is uploaded to TestFlight / the Play internal track during staging, and that exact binary is submitted / promoted to production |
| Desktop | Per-environment variants from the same commit (`.dev` / `.staging` identifiers, direct download only); production variants for all four channels ([ADR 0010](decisions/0010-desktop-direct-distribution.md)) | Production installers are built at candidate time and parked in R2 under `candidates/<version>/`. Promotion copies them to the locked version folder, publishes the update feeds and submits to the stores |
| Database schema | Migrations in the commit | Run on development → staging → production in order. Expand/contract only ([ADR 0003](decisions/0003-backend-express-postgres-drizzle.md)) |
| Content data | A content release (NDJSON snapshot + manifest) cut in development | The same release is applied to staging, then production. It requires the target environment's migrations to be at or past its minimum ([ADR 0014](decisions/0014-content-data-promotion.md)) |

## The pipeline

```mermaid
flowchart LR
  PR[Pull request<br/>lint · typecheck · unit · integration · Playwright] -->|merge to main| BUILD[Build once<br/>image · bundles · EAS update/builds · desktop]
  BUILD --> DEV[development<br/>deploy + migrate]
  DEV -->|smoke tests pass| STG[staging<br/>deploy + migrate<br/>TestFlight / Play internal]
  STG -->|full E2E pass<br/>+ soak window<br/>+ health check| TRAIN{Release train<br/>scheduled}
  TRAIN --> PROD[production<br/>staged rollout]
  PROD -->|health regression| RB[Auto-halt / rollback]
```

### Gates

| Promotion | Automatic when |
| --- | --- |
| PR → `main` | CI green (lint, typecheck, unit, API integration against real Postgres, Playwright on the web build) |
| `main` → development | Always (after the build succeeds) |
| development → staging | Smoke tests on development pass: `/health` reports the new sha, critical API flows, a Playwright smoke run, migrations applied cleanly |
| staging → production | Full Playwright + **Maestro** suites pass on staging builds, **and** the candidate has soaked for the policy's window, **and** the release health check passes (no new error groups, error rate not above the current production version), **and** no newer candidate has replaced it |

### The release train
Production doesn't take every commit the moment it's ready, because a busy day of merges would keep restarting the soak window and nothing would ever ship. Instead, a **scheduled train** promotes the newest staging candidate that has passed all gates. Cadence is set per target in the policy:

- **Server + web** (API, worker, web app, admin, marketing site): daily, for example.
- **Mobile JS updates (EAS Update)**: daily.
- **Store binaries** (iOS, Android, Mac App Store, Microsoft Store) and desktop direct builds: weekly, for example, and only when the native fingerprint or version changed.

## Production rollout and automatic rollback

| Target | Rollout | Automatic halt / rollback |
| --- | --- | --- |
| API + worker | Deploy new digest, wait for `/health` | `/health` fails or the server error rate spikes within 15 min → redeploy the previous digest (safe because migrations are expand-only) |
| Web / admin / site | Atomic symlink switch | Error spike in PostHog → switch the symlink back |
| EAS Update | Rollout percentage, e.g. 10% → 50% → 100% | Error/crash rate on the new update above baseline → roll back to the previous update |
| iOS / Mac App Store | Auto-submit for review → **phased release** after approval | Crash spike → pause the phased release via the App Store Connect API |
| Google Play | **Staged rollout** %, e.g. 5% → 20% → 50% → 100% | Crash spike → halt the rollout via the Play API |
| Windows Store + direct desktop | Publish the update feeds (the apps update themselves) | Error spike → revert `latest.json` to the previous version. (Percentage rollouts would need a Cloudflare Worker to serve the feed; not built yet) |

The **release health check** (`chainsaw release check --env <env> --version <v>`) queries PostHog for new error groups and error/crash rates on the new version versus the current one. The same check gates promotion and drives rollout steps and rollback.

## The promotion policy

One committed file controls automation. **Changing it is how you approve a change in behaviour.** The pipeline doesn't ask per release.

```ts
// promotion.config.ts
export default {
  paused: false,                     // master switch (also: the PROMOTION_PAUSED repo variable)
  stagingSoak: { server: "2h", mobileJs: "4h", binaries: "48h" },
  train: {
    server:   { schedule: "daily 10:00 Europe/London" },
    mobileJs: { schedule: "daily 10:00 Europe/London", rollout: [10, 50, 100] },
    binaries: { schedule: "weekly mon 10:00 Europe/London",
                ios: "phased", android: [5, 20, 50, 100] },
    desktop:  { schedule: "weekly mon 10:00 Europe/London" },
    content:  { schedule: "daily 10:00 Europe/London", soak: "1h", maxArchivedShare: 0.1 },
  },
  health: { maxNewErrorGroups: 0, maxErrorRateIncrease: 0.2 },
  manualApprovalFor: ["destructive-migrations",   // migrations tagged `-- chainsaw:destructive`
                      "large-content-removals"],  // content releases over maxArchivedShare
};
```

### Manual controls: the admin **Releases** page

The production admin dashboard (`admin.<domain>`) has a **Releases** console showing every track across development → staging → production. It shows what's live, what's in flight, gate results, soak time left, the next train and rollout %, and it's where you act ([ADR 0015](decisions/0015-release-console-in-admin.md)). It's a front end to the pipeline: the release controller on our server does the work ([ADR 0016](decisions/0016-ci-on-our-server.md)), so every action below is also available from the `chainsaw release` CLI over SSH if the production API is down. Release actions need the release-manager role, 2FA and a fresh login, and are audit-logged.

- **Publish content release:** in the *development* admin, next to the content editor.
- **Approve / reject:** destructive migrations and large content removals.
- **Advance / halt** a staged rollout.
- **Pause / resume** all promotion.
- **Promote now:** skip the remaining soak for a specific candidate (gates still run).
- **Roll back** an environment to a previous version.
- **Hotfix:** a fix merged to `main` can be marked `hotfix` to use a shortened soak; all gates still run.

### What is never automatic
- **Destructive ("contract") migrations** that drop or rename columns. They are tagged in the migration file and wait for approval.
- **Changes to `promotion.config.ts` itself.** They go through a normal PR.
- **Anything the agent does outside the pipeline** (e.g. a manual production deploy) still falls under [ADR 0012](decisions/0012-agent-driven-provisioning.md)'s approval gates. The agent ships through the pipeline, not around it.

## Third-party services per environment

| Service | development | staging | production |
| --- | --- | --- | --- |
| Postgres | Own DB, reset freely | Own DB | Own DB, nightly backups to R2 |
| PostHog | `<app>-development` project | `<app>-staging` project | `<app>-production` project |
| SES email | **Recipient allowlist enforced in code** (only your domain + test addresses) | Same allowlist | Everyone |
| Auth (Apple/Google sign-in) | Own redirect URIs / Services IDs per environment | Same | Same |
| R2 downloads | `dev/` feeds | `staging/` feeds | Production paths + `candidates/` |
| Content (`content` schema) | **Authored here** (editable) | Read-only; receives content releases | Read-only; receives content releases |
| Secrets | Infisical environment `development` | `staging` | `production` (only the release controller deploying `main` can read them) |
| EAS | Channel + branch `development` | `staging` | `production` |
| App stores | Not used (internal distribution) | TestFlight internal, Play internal track | Store releases |

## Two kinds of data

- **Customer data** (accounts, anything users create, anything about a person, in the `app` schema) **never leaves its environment**. Development and staging use synthetic seed data. A scrubbed copy of production in staging is possible later, but needs PII scrubbing designed first.
- **Content data** (what the app itself provides: articles, catalogues, reference data, in the `content` schema) is **authored in development and promoted like code**: development → staging → production as immutable, versioned **content releases**. Staging and production are read-only for content. Releases are validated, applied atomically, rolled back by re-applying the previous release, and have their own train in `promotion.config.ts`. A release that would archive a large share of rows waits for approval. Media files live once on `media.<domain>`, named by content hash, and are shared by all environments. Full design: [ADR 0014](decisions/0014-content-data-promotion.md).

## Provisioning

`chainsaw provision --env development|staging|production` sets up each environment's resources: DNS, Compose project, database, secrets, PostHog project, EAS channel, auth redirect URIs. See [PROVISIONING.md](PROVISIONING.md).
