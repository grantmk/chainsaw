# 0002. App client: Expo for iOS/Android/Web, Tauri for macOS/Windows stores

- **Status:** Proposed (OTA via xprem, [0018](0018-self-hosted-ota-updates.md); no Expo paid services, [0020](0020-no-expo-paid-services.md); marketing site is WordPress, [0021](0021-wordpress-marketing-site.md))
- **Date:** 2026-11-30

## Context
Five targets: iOS, Android, web, Mac App Store, Microsoft Store. One developer, so one UI codebase. The backend is TypeScript ([0001](0001-typescript-monorepo.md)). Debugging and fast hotfixes are top priorities.

The two real candidates were **Flutter** and **React Native via Expo**.

| | Flutter | Expo (React Native) |
| --- | --- | --- |
| iOS / Android | Excellent | Excellent |
| Web | Works, but canvas-rendered: heavier first load, weak SEO, weaker accessibility | `react-native-web` renders real DOM; Expo Router gives real URLs |
| macOS / Windows | **First-class, official** | Not officially supported by Expo as of late 2026. `react-native-macos`/`-windows` exist (Microsoft) and community "Expo Desktop" efforts are early |
| Language | Dart: separate from the TS backend; types must be generated from OpenAPI | TypeScript: shares schemas/types with the API and admin |
| Cloud builds | Build it yourself (Codemagic etc.) | Not used: local builds with `expo prebuild` + Xcode/Gradle + fastlane ([0020](0020-no-expo-paid-services.md)) |
| OTA hotfixes | Third-party (Shorebird, paid) | `expo-updates` with an open protocol, served by self-hosted xprem ([0018](0018-self-hosted-ota-updates.md)) |
| AI-agent fluency | Good | Very good (more training data, same language as everything else) |

## Decision
- **Expo (React Native) + Expo Router** is the single UI codebase, shipping natively to **iOS and Android** and as a static **web** app.
- **Tauri 2** is a thin desktop shell (`apps/desktop`) that **bundles the Expo web build** and ships it to the **Mac App Store** and **Microsoft Store**, and as **signed direct downloads** with a built-in auto-updater ([0010](0010-desktop-direct-distribution.md)). Tauri uses the OS webview (small binaries, not a bundled Chromium) and has official guides for both stores.
- The **marketing site** is separate: WordPress ([0021](0021-wordpress-marketing-site.md)).

## Alternatives considered
- **Flutter for everything:** the best option if *native desktop quality* were the priority. Rejected as the default because it splits the stack across two languages, loses EAS (cloud builds + OTA updates), and its web output is weaker. **This stays the documented fallback**: if an app built from chainsaw is desktop-first, reconsider per app.
- **Expo + react-native-macos/windows:** more native desktop, but it's out-of-tree from Expo, many Expo SDK modules don't support it, and maintenance cost is high for one person.
- **Electron instead of Tauri:** more mature and Chromium is consistent everywhere, but binaries are around 100MB+ versus ~10MB, and memory use is higher. Tauri's webview differences (WebKit on macOS, WebView2/Chromium on Windows) are manageable for an app already built for react-native-web.
- **iPad app on Apple Silicon Macs** ("Designed for iPad"): zero effort, but the experience is mediocre and doesn't help Windows. Could be a stopgap.
- **PWA submitted to Microsoft Store (PWABuilder):** viable for Windows, but doesn't help macOS. Tauri covers both with one setup.

## Consequences
- Write UI once with React Native primitives. Platform-specific code goes in `.ios.tsx` / `.android.tsx` / `.web.tsx` files only when needed.
- Desktop builds get the *web* code path. Native-only Expo modules (camera, haptics, secure-store…) need web fallbacks, or Tauri plugins exposed through a small `platform` adapter.
- Desktop needs real desktop polish (menus, shortcuts, window sizing) to pass Mac App Store Guideline 4.2 ("minimum functionality").
- Desktop builds run in `chainsaw ship`: macOS on a Mac (the dev machine or a Mac build host), Windows natively or cross-compiled ([0019](0019-immediate-promotion-any-dev-os-any-server.md)).
- Revisit if Expo ships official desktop support.
