---
name: chainsaw-feature
description: Adding a feature to an app built from chainsaw (new table, API route, screen, background job, or admin page).
---

# Add a feature

The recipe is in `docs/ARCHITECTURE.md`, section "Adding a feature". Follow it step by step; it is the single source of truth.

Work test-first: write the failing API test with `startTestApp()` and `signIn()` from `apps/api/src/test/harness.ts` before the route exists, and watch it go red.

**Done when** all of these hold:

- The table references its owner with `onDelete: "cascade"`, so account deletion removes the user's data, and its migration is generated and committed.
- Request and response shapes live in `packages/shared` and nowhere else.
- API tests cover unauthenticated (401), invalid input (400), the happy path, and another user's data staying invisible.
- The api-client has a validated method with a test; the screen uses it and has `testID`s and a Playwright test.
- The screen opens without an account unless it is useless without one; sign-in is asked for at the action that needs it (ADR 0032).
- New analytics events are in `packages/telemetry/src/events.ts`.
- `pnpm check` is green, `pnpm chainsaw doctor` lists no new changes to chainsaw's files, and any new tool or pattern is in `docs/app/STACK.md` (with an ADR in `docs/app/adr/` if it is a real choice).
