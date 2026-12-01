# 0015. Release console in the admin dashboard

- **Status:** Proposed
- **Date:** 2026-12-01
- **Extends:** [0007](0007-admin-dashboard.md) (admin pages), [0013](0013-environments-and-automatic-promotion.md) (manual controls), [0014](0014-content-data-promotion.md) (content releases)

## Context
Promotion development → staging → production is automatic ([0013](0013-environments-and-automatic-promotion.md)). The manual controls (pause, promote now, roll back, hotfix, approvals) need a home. The owner wants to see and drive promotion from the admin dashboard, for both code and content.

## Decision
Add a **Releases** page to the admin dashboard. It's a front end to the same pipeline, not a second deployment system: **the release controller on the public server ([0017](0017-local-dev-and-builds-public-staging-prod.md)) stays the orchestrator and the source of truth**. The console reads its state and asks it to act.

### What it shows
One view across development, staging and production, for each track:
- server + web
- mobile JS updates
- store binaries
- desktop builds
- content releases

For each environment it shows the version / sha / content release currently live, the candidate in flight, gate results (tests, smoke, health check), time left in the soak window, the next release-train time, and rollout % for staged rollouts. History links to the pipeline run, the git diff, and PostHog filtered to that version.

### What it can do
| Action | Effect | Gates |
| --- | --- | --- |
| **Publish content release** (your local development admin, next to the content editor) | Cuts a content release; the content train takes it from there | Validation runs as normal |
| **Promote now** | Skips the remaining soak for a candidate (to staging or production) | Tests + health check still run |
| **Pause / resume** | Stops/restarts all or one track's promotion | n/a |
| **Roll back** an environment/track | Runs the rollback workflow (previous image, web build, EAS update, content release, desktop feed; pauses store rollouts) | n/a (always allowed) |
| **Approve / reject** | Destructive migrations, content releases over the removal threshold | Recorded as an approval in the release controller's `ops` database |
| **Advance / halt rollout** | Moves a staged rollout to its next step, or halts it | Health check before advancing |

Nothing in the console can skip tests or the health check. It can only do what the pipeline already allows. Changing `promotion.config.ts` stays a pull request.

### Where it lives
- **Fully interactive only in the production admin** (`admin.<domain>`). Only the production API holds the internal service token for the release controller (reached over the server's internal Docker network). Staging and your local machine therefore can't trigger a production promotion through the console (your machine ships candidates; it doesn't approve or promote them).
- The staging admin shows the same page **read-only** (the same admin build, promoted like everything else), with a link to the production console. Your local admin can show status too, via `chainsaw release status`. Exception: **Publish content release** lives in your local development admin, where content is edited.
- **Fallback:** if the production API is down, the same actions are available from the `chainsaw release` CLI on the server (over SSH), rollback included.

### Who can use it
- A **release-manager** role (Better Auth admin plugin) on top of `admin`.
- Release actions need **2FA** and a fresh re-authentication (within the last 10 minutes).
- Every action is written to the admin audit log with who, what, which version, and the pipeline run it triggered.

## Alternatives considered
- **CLI only (`chainsaw release`):** works, and remains the fallback, but is harder to read at a glance.
- **The admin runs deployments itself** (SSH to the VPS, calling the store APIs directly): duplicates the pipeline, creates a second path that could skip gates, and puts deployment credentials on the API server. Rejected.
- **Interactive console in every environment's admin:** convenient, but means development/staging servers hold a token that can release to production. Rejected for isolation.

## Consequences
- One place to see where every change and content release is, and to act on it.
- The production API can ask the release controller to release. Mitigated by the internal-only service token, release-manager role + 2FA + re-auth, and the fact that gates still run. No GitHub token is involved.
- The console depends on GitHub's API. If GitHub is down, so is promotion; nothing is lost, it just waits.
