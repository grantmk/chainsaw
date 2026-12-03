# apps/app: the Expo app (iOS, Android, web; desktop via Tauri)

Read the repo's `CLAUDE.md` first. This file adds app-specific rules.

## Expo changes fast: do not trust your training data

Before writing code that touches an Expo or React Native API:
1. Read the `expo` major version in `package.json` (currently SDK 58).
2. Use the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`.
3. For anything else, start from https://docs.expo.dev/llms.txt (it lists corrections to common LLM mistakes).

## Rules

- **No Expo paid services** (no EAS Build/Submit/Update): builds run locally via `chainsaw ship`; OTA updates go through self-hosted xprem (`docs/decisions/0018-…`, `0020-…`).
- Add native packages with `npx expo install <pkg>` (picks SDK-compatible versions), never `pnpm add`.
- App identity (name, scheme, bundle IDs, colours) comes from the repo-root `chainsaw.config.ts` via `app.config.ts`. Never hard-code it.
- `ios/` and `android/` are generated (`expo prebuild`) and git-ignored. Configure native behaviour through `app.config.ts` and config plugins.
- Routes live in `src/app/` (Expo Router); everything else in `src/lib/` and `src/components/`.
- Talk to the API only through `src/lib/api.ts` (`@chainsaw/api-client`) and auth only through `src/lib/auth.ts`.
- Analytics and errors only through `src/lib/telemetry.ts` (typed events in `packages/telemetry/src/events.ts`).
- Show errors with `userMessage()`: it appends the short error code users quote to support.
- Interactive elements get a `testID` so Playwright (web) and Maestro (mobile) can find them.

## Commands

```bash
pnpm dev               # Expo dev server (press w for web)
pnpm ios / android     # local dev build on simulator/emulator (needs Xcode / Android SDK)
pnpm typecheck && pnpm lint
pnpm export:web        # production web build into dist/
pnpm test:e2e          # Playwright against the served web build (see playwright.config.ts)
```
