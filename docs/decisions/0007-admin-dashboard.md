# 0007. Admin dashboard: custom React + Vite app

- **Status:** Proposed
- **Date:** 2026-11-30

## Context
Need an internal dashboard to see users, app-specific data, and debugging info, and to perform support actions (ban, impersonate, resend email). It must work across every app built from chainsaw, with app-specific pages added easily.

## Decision
A small custom web app in `apps/admin`:
- **React + Vite + TanStack Router / Query / Table + shadcn/ui** (Tailwind).
- Talks to the API's `/v1/admin/*` routes, which need an `admin` role (Better Auth admin plugin). It never touches the database directly.
- **Built-in pages (generic, every app):** dashboard of key counts, users list/search, user detail (profile, sessions, recent errors, PostHog person/replay links, impersonate, ban, delete), error-code/`requestId` lookup, email log, audit log.
- **Releases console** ([0015](0015-release-console-in-admin.md)): see and drive promotion across development → staging → production (promote now, pause, roll back, approve, publish content releases).
- **Content editor** (your local development admin only; [0014](0014-content-data-promotion.md)).
- **Generic table browser:** read-only paginated view of any table on an allowlist, so new app tables show up with zero UI work. Custom pages added per app as needed.
- **Analytics charts stay in PostHog.** The admin links to PostHog dashboards instead of rebuilding charts.
- Every admin write action is recorded in an `audit_log` table.

## Alternatives considered
- **AdminJS** (auto-generated admin inside Express): quick start, but harder to customise and connects directly to the DB, bypassing API rules.
- **react-admin / Refine:** capable frameworks, but more abstraction than this needs. Revisit if admin grows large.
- **Retool / hosted tools:** fast, but per-seat cost and another vendor with DB access.
- **Building admin into the Expo app:** mixes concerns, and admin is desktop-browser work anyway.

## Consequences
- Some up-front UI work, reused by every app.
- Shares Tailwind vocabulary and the typed API client with the rest of the monorepo.
- Deploy behind admin auth, optionally also behind Cloudflare Access for defence in depth.
