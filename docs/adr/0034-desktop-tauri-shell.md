# 0034. Desktop shell as built: Tauri around the web export, bearer-token sign-in

- **Status:** Accepted
- **Date:** 2026-12-11
- **Builds on:** [0002](0002-app-client-expo-plus-tauri.md) (Tauri around the Expo web build), [0010](0010-desktop-direct-distribution.md) (four flavours, update feeds)

## Context
`apps/desktop` wraps the Expo web export in Tauri 2 ([0002](0002-app-client-expo-plus-tauri.md)). Building it settled several things:
- The window loads the page from `tauri://localhost` (macOS) or `http://tauri.localhost` (Windows). That's a different site from the API, so the browser doesn't send the API's `SameSite=Lax` session cookie, and sign-in can't work the way it does on the web.
- The app's name, identifier and link scheme must come from `chainsaw.config.ts`, like everything else.
- Each channel needs its own build.

## Decision
- **Sign-in: Better Auth's bearer plugin.** The API returns the session as a `set-auth-token` header (exposed through CORS). Desktop builds keep it in the webview's `localStorage` and send `Authorization: Bearer …` to Better Auth and to our API. The token is cleared on sign-out and on account deletion. The web build in a browser and the native apps are unchanged (cookie, and SecureStore). The desktop origins are constants in the API (`DESKTOP_ORIGINS`), allowed by CORS, Better Auth's trusted origins and our CSRF check. They aren't `.env` values, because they're the same for every app.
- **Which build it is:** the desktop build is the web export with `DISTRIBUTION_CHANNEL` baked in (`mac-direct`, `mac-app-store`, `windows-direct` or `windows-store`). The app reports that channel instead of `web` when it runs inside Tauri (`__TAURI_INTERNALS__`).
- **Config:** `src-tauri/tauri.conf.json` holds what every app shares. `scripts/config.ts` (tested) generates the app's part: the product name and identifier with `(Dev)`/`(Staging)` and `.dev`/`.staging` suffixes, the version, the window title, the deep-link scheme, and a CSP that lets the page reach only its own API and PostHog. `pnpm --filter @chainsaw/desktop build --channel <c>` merges that, plus `tauri.appstore.conf.json` (sandbox entitlements, `.app` for the `.pkg`) or `tauri.microsoftstore.conf.json` (offline WebView2), over the base. Icons are made from the app's own icon on every run.
- **Shell features:** the platform's standard menus, the window's size and place remembered (window-state), the app's link scheme opening it (deep-link), one copy running at a time (single-instance), links opening in the browser (opener). The web page may use nothing else (`capabilities/default.json`).
- **Testing:** Playwright drives the built Windows app through WebView2's debugging port (`apps/desktop/e2e`): sign in with an emailed code, stay signed in across a reload, sign out. macOS's WKWebView has no such port. The Mac build is checked by hand on a Mac (PLATFORMS.md).

## Alternatives considered
- **Cookies with `SameSite=None; Secure`:** they would need HTTPS in development, and WebKit's tracking prevention blocks third-party cookies anyway.
- **Serving the page from the API's own domain inside the window** (a remote URL): the app would stop working offline and wouldn't be the build we tested. It also goes against store rules for a packaged app.
- **Tauri's HTTP plugin (requests made by Rust):** it skips the browser's cookie rules, but every request would need to go through it, including Better Auth's client and PostHog. Bearer tokens are one switch in the existing clients.
- **Tauri's store plugin instead of `localStorage`:** it isn't more secret (it's a file in the same app data folder), and it adds an async API to a sync check.

## Consequences
- The token is readable by script in the page, unlike an httpOnly cookie. The CSP (only our own scripts and PostHog) is what keeps foreign script out, so keep it tight.
- Building on Windows needs the MSVC C++ build tools, and Rust picks the newest Visual Studio even if it has no C++ libraries (DEBUGGING.md, Known gotchas).
- Still to do (ROADMAP Phase 4/6): the updater (key, per-channel feeds), signing and notarization, the Mac build on a Mac, and the builds in `chainsaw ship`.
