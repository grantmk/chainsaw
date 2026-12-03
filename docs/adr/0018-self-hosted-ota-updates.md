# 0018. OTA updates: self-hosted xprem (open source) instead of EAS Update

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** EAS Update everywhere it appears ([0002](0002-app-client-expo-plus-tauri.md), [0013](0013-environments-and-automatic-promotion.md), [0017](0017-local-dev-and-builds-public-staging-prod.md))

## Context
Over-the-air (OTA) updates ship JavaScript-only changes to installed iOS/Android apps without a store release. EAS Update is Expo's hosted, paid service, and the owner wants no Expo paid services ([0020](0020-no-expo-paid-services.md)). The `expo-updates` client in the app can point at any server implementing the open **Expo Updates protocol**. **We use an existing server, not one we build.**

## Decision
Run **[xprem](https://github.com/mercuretechnologies/xprem)** (formerly expo-open-ota). Its MIT-licensed core covers what we need: publishing, branches, channels, rollbacks, the dashboard and Prometheus metrics. Its paid extras (RBAC, SSO, branch protection) aren't needed.
- **Client:** the app's standard `expo-updates` library, with `updates.url` pointing at xprem (`updates.<domain>`). Each build has its channel (`staging` / `production`) baked in.
- **Server:** xprem's Docker image, run as a Kamal accessory on the public server ([0022](0022-kamal-deploys.md)). Its dashboard sits behind Cloudflare Access.
- **Storage:** Cloudflare R2 (supported natively).
- **Code signing:** standard `expo-updates` code signing. The private key comes from Infisical as an environment variable. **Back it up:** losing it means installed apps can't accept updates until a new store build ships.
- **Publishing:** `chainsaw ship` publishes each update once with xprem's CLI (`eoas`) to a branch.
- **Promotion:** the release controller remaps the `staging`, then `production`, channel to that branch, using xprem's own channel → branch mapping. **Rollback** remaps the channel back. Nothing is rebuilt.
- **Compatibility:** `runtimeVersion` uses the fingerprint policy (`@expo/fingerprint`), so updates only reach compatible binaries.
- **Failure mode:** if xprem is down, apps keep running their current update.
- **Verify on setup:** that the current xprem version manages channels and branches itself, with no Expo account. Older Expo Open OTA docs relied on Expo for that.

## Alternatives considered
- **Build our own Expo Updates protocol server:** rejected. **Don't rebuild the wheel.**
- **EAS Update:** paid and hosted. Rejected ([0020](0020-no-expo-paid-services.md)).
- **Xavia OTA** (MIT): simpler, less mature. The fallback if xprem doesn't work out (same protocol, so no app change).
- **Hot Updater** (MIT): replaces the `expo-updates` client with its own library. Rejected to stay on Expo's standard client.

## Consequences
- No OTA vendor fees and no update server code of our own: we run, configure and upgrade xprem.
- The release controller only calls xprem (publish, remap, roll back); OTA still appears in the Releases console.
- Percentage rollouts are whatever xprem supports. Our default rollout is 100% with automatic rollback ([0019](0019-immediate-promotion-any-dev-os-any-server.md)).
- The OTA code-signing key joins the "unrecoverable, back it up" list with the Tauri updater key.
