# 0004. Auth: Better Auth

- **Status:** Proposed
- **Date:** 2026-11-30

## Context
Every app needs sign-up/sign-in on five platforms, session management, an admin role, and store-mandated features (Sign in with Apple, account deletion). User data should live in our own Postgres so the admin dashboard and app tables can join on it.

## Decision
Use **Better Auth**, a self-hosted TypeScript auth library:
- Mounted in Express; stores users/sessions/accounts in our Postgres through its Drizzle adapter.
- **Sign-in methods:** email one-time code (sent through SES, so no passwords to reset), **Sign in with Apple**, **Google**. Passwords optional per app.
- **Expo plugin** for native session storage (secure store) and deep-link OAuth callbacks; cookies on web/desktop.
- **Admin plugin** for roles, ban/unban, session revocation and **impersonation** (powers the admin dashboard and debugging).

## Alternatives considered
- **Clerk / Auth0:** fast to start, but per-user pricing, user data held by a third party, and harder joins with app data.
- **Supabase Auth:** good, but pulls toward the Supabase platform; we're on plain Postgres + Express.
- **Roll our own:** auth is where subtle bugs become security incidents. No.
- **Passport.js:** low-level, and the session/OAuth/mobile wiring is left to us.

## Consequences
- No per-user auth bill; full control; data stays in our DB.
- We own auth uptime and must keep the library updated (security patches).
- Apple's Sign in with Apple setup (Services ID, key) is part of the per-app setup guide.
