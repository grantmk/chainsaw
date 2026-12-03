# 0024. Admin dashboard built on react-admin (ra-core + Shadcn Admin Kit)

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** the "hand-build every page" part of [0007](0007-admin-dashboard.md) (its scope and rules still stand)

## Context
[0007](0007-admin-dashboard.md) planned a hand-built React admin. Per "don't rebuild the wheel", we checked admin frameworks in depth (2026-12-02):
- Refine: maintenance has slowed.
- AdminJS: stalled, no Drizzle support, and it bypasses our API.
- Appsmith, ToolJet, Budibase: audit log and roles are paid, and each keeps its own separate user accounts.
- Better Auth: has no open-source admin UI.

## Decision
Build `apps/admin` on **react-admin's headless core (`ra-core`) with Marmelab's [Shadcn Admin Kit](https://github.com/marmelab/shadcn-admin-kit)**. Both are MIT, use shadcn/Tailwind and TanStack Query, and have a TanStack Router adapter. We use only the free edition. The paid modules (audit log, roles, history) aren't needed: our API writes the audit log server-side, and access checks are free.

**What we write (glue):**
- A typed **data provider** that calls our `/v1/admin/*` API using the Zod schemas in `packages/shared`.
- An **auth provider** on top of the Better Auth client: session, roles (`admin`, `release-manager`), 2FA, and fresh re-login for sensitive actions.
- The `/v1/admin/*` API routes. They wrap Better Auth's admin plugin (ban, impersonate, sessions) and write the audit log.
- User-detail panels (sessions, recent errors, PostHog links), the request-ID lookup and the email log.
- **Admin-edited data pages** ([0023](0023-one-database-no-content-system.md)): list/edit pages per editable table, added by an agent when an app needs them. A generic read-only table browser comes from react-admin's guessers.
- The **Releases** page ([0015](0015-release-console-in-admin.md)) as a custom route.

## Consequences
- Tables, filters, forms, layout and routing come from the kit.
- Shadcn Admin Kit is copied into our repo by the shadcn CLI. We own those files and merge upstream changes by hand, and the kit is young (1.0.x).
- Check on setup: Shadcn Admin Kit with the TanStack Router adapter. Its docs show React Router; fall back to that if needed.
