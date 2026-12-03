# 0006. Analytics + error/crash tracking: PostHog

- **Status:** Accepted (analytics and errors: PostHog only, re-check native crash coverage after the first release; region set per app in `chainsaw.config.ts`; the app's web build uses `posthog-react-native` too (one SDK for every app platform) rather than `posthog-js`; source maps and symbols are uploaded by `chainsaw ship`, not CI, per [0017](0017-local-dev-and-builds-public-staging-prod.md))
- **Date:** 2026-11-30

## Context
We need product analytics and crash/error reporting on all five client targets plus the server. "Crashlytics" (Firebase) was mentioned, but Firebase Crashlytics doesn't cover web, Windows or macOS-via-Tauri. Fewer vendors means fewer places to look while debugging.

## Decision
- **PostHog** for analytics (events, funnels, retention), **session replay**, **feature flags**, and **error tracking**.
- SDKs: `posthog-react-native` (iOS/Android), `posthog-js` (web, desktop webview, admin, marketing site), `posthog-node` (API + worker).
- Everything goes through `packages/telemetry`, a thin wrapper with:
  - typed event names (a single `events.ts`, so no typo'd event names)
  - `identify`/`reset` tied to auth
  - `captureException` with standard context (`requestId`, `APP_VERSION`, `GIT_SHA`, `platform`, `APP_ENV`)
- CI uploads **JS source maps** and **native debug symbols** (dSYMs, R8 mappings) per build so stack traces are readable. The Expo config plugin supports native symbol upload.

## Alternatives considered
- **Sentry:** the most mature crash reporter (native crash detail, release health, performance tracing). Not chosen *yet* to avoid a second vendor. The `telemetry` wrapper means adding Sentry later only touches one package.
- **Firebase Crashlytics + Google Analytics:** mobile-only; leaves web/desktop uncovered.
- **Datadog:** strong, but costs and complexity are aimed at bigger teams.

## Consequences
- One place to go from "user X had a problem" to their events, replay and errors.
- **Watch:** PostHog's error tracking is younger than Sentry's. JS exceptions are well covered. Verify native crash capture (iOS signal crashes, Android NDK) works after the first real release using the debug menu's "Native test crash". If gaps show up, add Sentry for crashes only.
- Session replay must mask sensitive inputs (on by default). Record the PostHog region choice (US/EU) per app for privacy policies.
