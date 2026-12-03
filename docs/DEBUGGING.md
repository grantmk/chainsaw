# Debugging

Debuggability is the main reason chainsaw exists. Everything here gets built into the template from day one, so it isn't bolted on later during a production incident.

## Principles

1. **Every event can be traced across systems.** A user, a request, a build and a session each have an ID, and those IDs appear everywhere: logs, PostHog, error reports, the admin dashboard.
2. **Know exactly which code is running.** Every client and server reports `APP_ENV`, `APP_VERSION`, `GIT_SHA`, `platform` and `DISTRIBUTION_CHANNEL`. The same version can behave differently in a sandboxed store build and a direct build.
3. **Reproduce before fixing.** A bug becomes a failing test first, then gets fixed.
4. **Local mirrors production.** Real Postgres, real email flow (caught by Mailpit), same migrations, realistic seed data.
5. **Fail loudly at startup, not quietly at runtime.** Env config is validated by Zod when the process boots.

## Built-in debugging tools

### IDs that tie everything together

| ID | Created by | Appears in |
| --- | --- | --- |
| `userId` | API at signup | Logs, PostHog `distinct_id` (via `identify`), error reports, admin |
| `requestId` | Client, per request (`x-request-id`) | API logs, error responses, PostHog exceptions |
| `sessionId` | PostHog SDK | Session replay, events, exceptions |
| `GIT_SHA` / `APP_VERSION` | `chainsaw ship` at build time | Every event, every error, `/health` |
| `DISTRIBUTION_CHANNEL` | `chainsaw ship` at build time (`mac-direct`, `windows-store`, …) | Every event, every error, `x-app-channel` header |

Rule: call `posthog.identify(userId)` right after login, and `posthog.reset()` on logout. Without this, nothing else connects.

### Server

- **Structured logs (pino):** JSON in deployed environments, pretty-printed locally. Each request logs start and end with method, route, status, duration, `requestId` and `userId`.
- **Error middleware:** one place turns thrown errors into `{ error, code, requestId }`. It reports unexpected errors (not 4xx validation errors) to PostHog with context.
- **`GET /health`:** reports DB connectivity, version and git sha. Used by uptime checks and by you.
- **VS Code `launch.json`:** attach the debugger to the API (`node --inspect`) and to Vitest.
- **Seed scripts:** `pnpm db:seed` creates realistic users and data, including edge cases (empty account, huge account, banned user).
- **Production data reproduction:** restore a backup (WAL-G to any point in time, or the nightly dump) into a scratch database with the restore-drill script ([0025](decisions/0025-backups-with-existing-tools.md)) to reproduce data-dependent bugs. This doubles as the backup restore drill. Treat it as production data (PII) and delete it afterwards.
- **Staging/production logs:** `kamal app logs -d production --grep <requestId>` (or `-d staging`).

### Clients (app, desktop, admin)

- **PostHog session replay:** see what the user did before the bug. Enabled on web and mobile; inputs masked by default.
- **Error tracking with readable stack traces:** `chainsaw ship` uploads source maps (JS) and native debug symbols (iOS dSYMs, Android R8/ProGuard mappings) for every build. Without them, stack traces are unreadable.
- **Hidden debug menu** (only in non-production builds, or for admin users):
  - current env, version, sha, `userId`, `sessionId`
  - environment switcher (development on your machine / staging / production API)
  - feature flag overrides
  - recent network requests with their `requestId`s
  - "Copy diagnostics" button (puts all of the above on the clipboard for bug reports)
  - "Throw test error" and "Native test crash" buttons, to check the error pipeline end to end
- **User-facing error codes:** error screens show a short code (derived from `requestId`). Users quote it, and you search for it.
- **Dev tools:** React Native DevTools (Expo), the web inspector in Tauri dev builds, browser devtools for web/admin.

### Admin dashboard

- Look up a user by email or ID → see profile, sessions, recent errors, a link to their PostHog person page and replays.
- Look up an error code / `requestId`.
- **Impersonate user** (Better Auth admin plugin): see the app exactly as that user sees it. Every impersonation is recorded in an audit log.
- Ban/unban, revoke sessions, resend verification email.

### Feature flags and kill switches

Gate risky features behind PostHog feature flags. A flag can turn off a broken feature in seconds, which beats waiting for app store review.

## Playbook: from bug report to fix

1. **Get an ID.** Error code, `requestId`, user email, or the "Copy diagnostics" output.
2. **Find the trace.** Admin → user → recent errors / PostHog person → replay of the session. Logs filtered by `requestId`.
3. **Identify the build and environment.** Check `APP_ENV` / `APP_VERSION` / `GIT_SHA` / `DISTRIBUTION_CHANNEL` on the event. Each environment has its own PostHog project.
   - Is the bug already fixed in a newer build?
   - Is it only in one channel (sandbox, signing, updater)?
   - Did it show up in development or staging first? The candidate's history is in the pipeline run.
4. **Stop the damage if needed.** Turn off the feature flag, run the **rollback** workflow, or pause promotion. Fixes go through `chainsaw ship` like everything else; they reach production minutes after staging smoke tests pass.
5. **Reproduce locally.** Seed or copy the relevant state. Write a **failing test** (Vitest/Supertest for API logic, Playwright for web flows, Maestro for mobile flows).
6. **Fix, then watch the test pass.**
7. **Ship and verify.** Watch PostHog for the error going quiet on the new version.
8. **Record what you learned.** If this kind of bug could happen again, add a guard (validation, test, lint rule) and a line under "Known gotchas" below.

## Testing pyramid

| Layer | Tool | Runs |
| --- | --- | --- |
| Unit | Vitest | Every `chainsaw ship` (and locally while working) |
| API integration | Vitest + Supertest + real Postgres (Docker) | Every `chainsaw ship` |
| Web / admin E2E | Playwright | Every `chainsaw ship`; a smoke subset against staging |
| Mobile E2E | Maestro (critical flows: sign up, sign in, core action, delete account) | Every `chainsaw ship` |

## Known gotchas

_Add entries here as they're found: symptom → cause → fix._

- **Email templates crash with `React is not defined` when run outside `packages/emails`** → tsx applies the JSX setting only from the tsconfig of the directory it starts in → every `.tsx` template starts with `/** @jsxRuntime automatic */ /** @jsxImportSource react */` (guarded by `packages/emails/src/runtime.test.ts`).
- **New auth plugin, but no table/column for it** → Better Auth's tables are generated → `pnpm --filter @chainsaw/api auth:schema`, then `pnpm --filter @chainsaw/db db:generate` and commit the migration.
- **Tests fail with "Could not find a working container runtime strategy"** → integration tests start Postgres with Testcontainers → start Docker.
- **`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` (e.g. "parameter property is not supported in strip-only mode") when Expo loads `app.config.ts`** → Expo, like Node 22.6+, strips TypeScript types instead of compiling, so syntax that generates code (parameter properties, enums, namespaces) fails → `erasableSyntaxOnly` is on in every tsconfig so `tsc` catches it first; write fields out explicitly.
- **A tool fails at runtime after `pnpm install` (e.g. tsx/esbuild "binary not found")** → pnpm blocks dependency install scripts by default → add the package to `onlyBuiltDependencies` in `pnpm-workspace.yaml` (only after checking what its script does).
- **typescript-eslint errors after a TypeScript upgrade** → typescript-eslint supports TypeScript `<6.1` (as of Dec 2026); TypeScript 7 is the new native compiler → keep `typescript` pinned to `~6.0` until typescript-eslint supports 7.
- **`docker compose pull` fails with `429 Too Many Requests`** → anonymous Docker Hub rate limit (common on shared IPs) → `docker login`, or pull via a mirror (e.g. `mirror.gcr.io/library/postgres:18-alpine`) and retag.
- **Postgres 18 container loses data / won't start with an old volume** → the 18+ image stores data under `/var/lib/postgresql/<major>/docker` → mount the volume at `/var/lib/postgresql` (as `infra/docker-compose.yml` does), not `/var/lib/postgresql/data`.
