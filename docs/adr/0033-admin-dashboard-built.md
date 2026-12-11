# 0033. Admin dashboard as built: our API for reads, Better Auth for actions

- **Status:** Accepted
- **Date:** 2026-12-11
- **Refines:** [0024](0024-react-admin.md) (the stack still stands; this records what building it settled)

## Context
Building `apps/admin` on react-admin + Shadcn Admin Kit ([0024](0024-react-admin.md)) settled several things that ADR left open: where admin actions go, which router to use, how the kit's copied code fits our strict TypeScript and lint, and how impersonation behaves in a browser that holds one session.

## Decision
- **Reads go through `/v1/admin/*`** (admin role only): users list and detail (sessions, emails), dashboard counts, email log, audit log, and a look-up that takes a request ID or the short code users quote (`ERR-3F9A1C2B`, the ID's first 8 hex digits). Shapes are Zod schemas in `packages/shared/src/admin.ts`; the typed client is `api.admin.*`.
- **Actions call Better Auth's admin plugin directly** (`/v1/auth/admin/*`: ban, unban, set role, sign out everywhere, impersonate), through the Better Auth client. Its after-hook already writes every one to `audit_log` with the acting admin and the request ID. Wrapping each in our own route would add code and no safety.
- **Sign-in is the app's**: an emailed one-time code. The auth provider lets in only `role = admin`; anyone else is signed straight out with "That account isn't an admin."
- **React Router**, react-admin's default. The kit's docs and examples use it; [0024](0024-react-admin.md) named it as the fallback.
- **The kit is vendor code.** Its files (`src/components/admin/**`, `src/components/ui/**`, `src/hooks/**`) are copied from the kit's registry at their original paths, outside our lint, and kept as published. They need the Base UI flavour of shadcn (`"style": "base-vega"` in `components.json`), and `verbatimModuleSyntax`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` off in `apps/admin/tsconfig.json`. Our own admin code (`src/pages`, `src/providers.ts`, `src/lib`) is linted like everything else. The kit's telemetry beacon is off (`disableTelemetry`).
- **Impersonation:** "View the app as this user" opens the web app in a new tab as them. While it lasts, the admin tab shows only "You're viewing the app as …" with a Stop button, because the browser's one session is now theirs and the admin routes would refuse it.
- **Local port:** `ADMIN_PORT` (5180 + the project's block), and its origin is in `WEB_ORIGINS`.

## Alternatives considered
- **`/v1/admin/*` wrappers for every action** (as [0024](0024-react-admin.md) sketched): the same audit record, more code to keep in step with Better Auth.
- **TanStack Router adapter:** possible, but off the kit's documented path for no gain in an internal tool.
- **Running the kit's code through our strict rules:** about 125 type errors in code we don't author; fixing them would make every kit update a merge by hand.
- **The shadcn CLI as the installer:** it flattened the kit's paths and rewrote imports wrongly (the breadcrumb broke), and pointed `cn` at an unrelated npm package. The registry's files are written verbatim instead (see DEBUGGING.md, Known gotchas).

## Consequences
- New app tables get an admin page by adding a `Resource` and, if editable, a route; the read pattern is `routes/admin.ts`.
- Still to do (ROADMAP Phase 5): two-factor sign-in and a fresh re-login for sensitive actions, PostHog links per user, deleting a user from the admin (Better Auth's admin `remove-user` skips our account-deletion cleanup, so it needs our own route), and the Releases page.
- The admin's API URL is fixed at build time for now; runtime `/config.json` arrives with Phase 6b.
