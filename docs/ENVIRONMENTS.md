# Environments and promotion

Every change moves **development (your local machine) → staging → production (public servers)**. Shipping from your machine is one command. Promotion after that is **automatic**, driven by tests, health checks and a committed promotion policy. Decision records: [ADR 0013](decisions/0013-environments-and-automatic-promotion.md), [ADR 0017](decisions/0017-local-dev-and-builds-public-staging-prod.md).

## The environments

| Env (`APP_ENV`) | Runs on | Purpose | Gets | Who uses it | Data |
| --- | --- | --- | --- | --- | --- |
| `development` | **Your local machine** (Mac) | Building, debugging, content authoring, all builds and test suites | Your working copy | You, agents | Docker Postgres, synthetic seeds, Mailpit |
| `staging` | Public server | Release candidates: production-like, smoke tests, soak time | Every candidate `chainsaw ship` uploads | You, internal testers (TestFlight internal, Play internal track) | Synthetic data at realistic volume. **Never real user data** |
| `production` | Public server | Real users | Staging candidates that pass gates + soak, via the release train | Everyone | Real data, backed up |

Staging and production run as separate Docker Compose projects on the public server ([ADR 0008](decisions/0008-hosting.md)). By default that's one server; they can be split onto two by changing the host mapping in `chainsaw.config.ts`. An always-on `ops` project there runs the **release controller** and a private Docker registry. Each environment has its own database, secrets and subdomains:

| | development (local) | staging | production |
| --- | --- | --- | --- |
| API | `localhost:3000` (optional public tunnel: `api.dev.<domain>`) | `api.staging.<domain>` | `api.<domain>` |
| Web app | `localhost` dev server | `app.staging.<domain>` | `app.<domain>` |
| Admin | `localhost` dev server (content editor lives here) | `admin.staging.<domain>` | `admin.<domain>` |
| Marketing site | `localhost` dev server | `staging.<domain>` | `<domain>` |
| Web access | Your machine (tunnelled pages behind Cloudflare Access) | Cloudflare Access (you + testers), `noindex` | Public |

The optional **Cloudflare Tunnel** gives local development a public HTTPS URL when it needs one: testing on a phone outside your network, OAuth redirect URIs, SES/SNS webhooks.

## Principle: build once, promote the same thing

What gets tested in staging should be **exactly** what reaches production, not a rebuild that might differ. Environment-specific values (API URL, PostHog key, etc.) are therefore supplied **at runtime** wherever possible. Where a platform bakes the environment into the binary, every environment's variant is built **from the same commit at the same time**.

| Artifact | Built | How it's promoted |
| --- | --- | --- |
| API + worker | One Docker image per commit (tagged by git sha, pinned by digest) | The same image digest is deployed to each environment in turn; each environment runs its own migrations |
| Web app, admin, marketing site | One static bundle per commit | Copied into the next environment's release folder. Env config comes from a per-environment `/config.json` served by Caddy. Rollback = switch the `current` symlink back |
| Mobile, JS-only change | One **EAS Update** per commit (same native fingerprint) | The *same* update group is republished from the `development` → `staging` → `production` branches. Runtime config is chosen by the binary's channel |
| Mobile, native change | `staging` (internal distribution, `.staging` bundle ID) and `production` profiles built from the same commit, on EAS or locally (`eas build --local`). Development uses a dev client build (`.dev` bundle ID) that you rebuild only when native code changes | The staging variant is installed by testers. The **production binary** is uploaded to TestFlight / the Play internal track during staging, and that exact binary is submitted / promoted to production |
| Desktop | Built on your Mac: macOS natively, Windows cross-compiled. A `.staging` variant (direct download only) plus production variants for all four channels, from the same commit ([ADR 0010](decisions/0010-desktop-direct-distribution.md)). Development uses `tauri dev` | Production installers are built at candidate time and parked in R2 under `candidates/<version>/`. Promotion copies them to the locked version folder, publishes the update feeds and submits to the stores |
| Database schema | Migrations in the commit | Run locally first, then on staging, then production. Expand/contract only ([ADR 0003](decisions/0003-backend-express-postgres-drizzle.md)) |
| Content data | A content release (NDJSON snapshot + manifest) cut in development (your local admin) | The same release is applied to staging, then production. It requires the target environment's migrations to be at or past its minimum ([ADR 0014](decisions/0014-content-data-promotion.md)) |

## The pipeline

```mermaid
flowchart LR
  subgraph LOCAL["Your machine (development)"]
    WORK[Work on a branch] -->|merge to main + push| SHIP["chainsaw ship<br/>clean worktree at the pushed commit<br/>all tests incl. Playwright + Maestro<br/>build every artifact once"]
  end
  subgraph SERVER["Public server(s)"]
    STG[staging<br/>deploy + migrate + smoke<br/>TestFlight / Play internal]
    TRAIN{Release train<br/>scheduled}
    PROD[production<br/>staged rollout]
    RB[Auto-halt / rollback]
  end
  SHIP -->|upload candidate| STG
  STG -->|smoke pass + soak<br/>+ health check| TRAIN
  TRAIN --> PROD
  PROD -->|health regression| RB
```

### `chainsaw ship`
You or an agent run it after merging to `main`. Optionally, `chainsaw watch` runs it automatically whenever `main` moves.
1. Refuses uncommitted or unpushed work. It builds from a **clean `git worktree` of the pushed commit**, never your working copy.
2. Runs every check: lint, typecheck, unit + integration tests (Postgres in Docker), Playwright, **Maestro** on the iOS simulator and Android emulator.
3. Builds each artifact once: API image (for the server's CPU architecture), web bundles, EAS update or binaries, desktop installers (macOS native, Windows cross-compiled).
4. Uploads the candidate (image → the server's private registry; bundles → the release controller; installers → R2 `candidates/`; mobile → EAS) and registers it with the release controller.

After that everything runs on the server and doesn't need your machine: staging deploy, soak, trains, rollouts, rollback.

### Gates

| Promotion | Automatic when |
| --- | --- |
| Local → staging (`chainsaw ship`) | Clean, pushed commit on `main`; lint, typecheck, unit, API integration, Playwright and Maestro all pass locally; every artifact built |
| staging → production | Staging deploy succeeded and smoke tests pass (`/health` reports the new sha, critical API flows, Playwright smoke against staging), **and** the candidate has soaked for the policy's window, **and** the release health check passes (no new error groups, error rate not above the current production version), **and** no newer candidate has replaced it |

### The release train
Production doesn't take every candidate the moment it's ready, because a busy day of shipping would keep restarting the soak window and nothing would ever reach production. Instead, a **scheduled train** promotes the newest staging candidate that has passed all gates. Cadence is set per target in the policy:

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

The production admin dashboard (`admin.<domain>`) has a **Releases** console showing every track across staging → production (plus the latest candidate shipped from development). It shows what's live, what's in flight, gate results, soak time left, the next train and rollout %, and it's where you act ([ADR 0015](decisions/0015-release-console-in-admin.md)). It's a front end to the pipeline: the release controller on the server does the work ([ADR 0017](decisions/0017-local-dev-and-builds-public-staging-prod.md)), so every action below is also available from the `chainsaw release` CLI over SSH if the production API is down. Release actions need the release-manager role, 2FA and a fresh login, and are audit-logged.

- **Publish content release:** in your *local* (development) admin, next to the content editor.
- **Approve / reject:** destructive migrations and large content removals.
- **Advance / halt** a staged rollout.
- **Pause / resume** all promotion.
- **Promote now:** skip the remaining soak for a specific candidate (gates still run).
- **Roll back** an environment to a previous version.
- **Hotfix:** `chainsaw ship --hotfix` uses a shortened soak; all gates still run.

### What is never automatic
- **Destructive ("contract") migrations** that drop or rename columns. They are tagged in the migration file and wait for approval.
- **Changes to `promotion.config.ts` itself.** They're reviewed and committed like any code change, and need the owner's approval.
- **Anything the agent does outside the pipeline** (e.g. a manual production deploy) still falls under [ADR 0012](decisions/0012-agent-driven-provisioning.md)'s approval gates. The agent ships through the pipeline, not around it.

## Third-party services per environment

| Service | development | staging | production |
| --- | --- | --- | --- |
| Postgres | Docker on your machine, reset freely | Own DB on the server | Own DB on the server, nightly backups to R2 |
| PostHog | `<app>-development` project (optional locally) | `<app>-staging` project | `<app>-production` project |
| Email | **Mailpit** on your machine (nothing is sent) | SES with a **recipient allowlist enforced in code** (only your domain + test addresses) | SES, everyone |
| Auth (Apple/Google sign-in) | Redirect URIs on `localhost` / the dev tunnel | Own redirect URIs / Services IDs | Own redirect URIs / Services IDs |
| R2 downloads | Not used (`tauri dev`) | `staging/` feeds | Production paths + `candidates/` |
| Content (`content` schema) | **Authored here**, in your local admin (editable) | Read-only; receives content releases | Read-only; receives content releases |
| Secrets | Infisical environment `development`, read on your machine | `staging`, read by the release controller | `production`, read only by the release controller |
| EAS | Dev client + channel `development`, pointed at your local API | `staging` | `production` |
| App stores | Not used | TestFlight internal, Play internal track | Store releases |

## Two kinds of data

- **Customer data** (accounts, anything users create, anything about a person, in the `app` schema) **never leaves its environment**. Development and staging use synthetic seed data. A scrubbed copy of production in staging is possible later, but needs PII scrubbing designed first.
- **Content data** (what the app itself provides: articles, catalogues, reference data, in the `content` schema) is **authored in development and promoted like code**: development → staging → production as immutable, versioned **content releases**. Staging and production are read-only for content. Releases are validated, applied atomically, rolled back by re-applying the previous release, and have their own train in `promotion.config.ts`. A release that would archive a large share of rows waits for approval. Media files live once on `media.<domain>`, named by content hash, and are shared by all environments. Full design: [ADR 0014](decisions/0014-content-data-promotion.md).

## Provisioning

`chainsaw provision --env development` sets up your local machine (Docker services, dev secrets, the optional Cloudflare Tunnel, the dev PostHog project, the EAS dev channel). `--env staging|production` sets up each server environment: DNS, Compose project, database, secrets, PostHog project, EAS channel, auth redirect URIs. See [PROVISIONING.md](PROVISIONING.md).
