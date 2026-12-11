# 0032. The app opens without an account; sign-in is asked for only when a feature needs it

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

[0004](0004-auth-better-auth.md) chose how people sign in (Better Auth, emailed one-time codes), but not when. The template's root layout showed only the sign-in screen to anyone without a session, so a new user met a login before seeing anything of the app. Nobody decided that; it was the starter's default, and every app built from chainsaw would have inherited it.

It's also a poor default for the stores. Apple's App Review Guidelines (5.1.1) say apps shouldn't require registration unless the app's core features need an account. And people who haven't seen what an app does have no reason to hand over their email.

## Decision

- **Screens are open to everyone by default.** The root layout (`apps/app/src/app/_layout.tsx`) puts the home screen, settings and the sign-in screen in the group anyone can reach.
- **Sign-in is a choice, or a step at the action that needs it.** A "Sign in" button on home and settings, or a feature calling `router.push("/sign-in")` when someone tries to save or sync, opens it. It has a "Not now", and it goes back to where the person was once they're signed in.
- **A screen goes behind sign-in only if it is useless without an account** (the debug menu, which also needs a role). Each screen sits in the layout's open group or its account group, so the choice is made per screen.
- **The API is unchanged:** routes with user data still require a session (401 without one). A screen that shows user data asks for that data only when there is a session.
- Accounts keep everything 0004 gives them: per-user data deleted with the account, admin, and `userId` in traces. Before sign-in, analytics use PostHog's anonymous ID, which `identify` links to the user at sign-in.

## Alternatives considered

- **Keep the login wall and let each app remove it:** every app would have to undo the template, and the default would fail review for apps that don't need accounts.
- **A switch in `chainsaw.config.ts` for "requires sign-in":** a single switch for the whole app hides the real question, which is per feature: what needs an account?
- **Anonymous accounts (create a guest user on first launch):** makes server data possible before sign-in, but fills the database with throwaway users and makes merging them into real accounts our problem. An app that needs it can add Better Auth's anonymous plugin.

## Consequences

- The web e2e (`apps/app/e2e/auth.spec.ts`) checks the app opens without an account and that "Not now" backs out of sign-in. The Maestro flow starts by tapping "Sign in".
- The feature recipe in `docs/ARCHITECTURE.md` asks each new screen where it sits: open, or behind sign-in at the action that needs it.
- The root layout no longer unmounts its screens while the session is fetched again, only on the first load; otherwise signing in or out would drop people back on the home screen.
