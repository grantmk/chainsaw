# 0018. Self-hosted, open-source OTA updates instead of EAS Update

- **Status:** Proposed
- **Date:** 2026-12-02
- **Supersedes:** EAS Update everywhere it appears ([0002](0002-app-client-expo-plus-tauri.md), [0013](0013-environments-and-automatic-promotion.md), [0017](0017-local-dev-and-builds-public-staging-prod.md))

## Context
Over-the-air (OTA) updates ship JavaScript-only changes to installed iOS/Android apps without a store release. EAS Update is Expo's hosted, proprietary service. The owner wants an open-source option. Expo publishes the **Expo Updates protocol** as an open spec, and the `expo-updates` client library in the app can point at any server that implements it.

## Decision
- **Client:** keep `expo-updates` (part of the Expo SDK), with `updates.url` pointing at **our own update server** (`updates.<domain>`). Each build sends its channel (`staging` / `production`), which is also how the app picks its runtime config.
- **Server:** an implementation of the **Expo Updates protocol** inside the release controller on the public server (TypeScript, `tools/chainsaw`). It starts from Expo's reference implementation, [`expo/custom-expo-updates-server`](https://github.com/expo/custom-expo-updates-server).
  - **Manifest endpoint:** dynamic and small, answered by the controller from its `ops` database (which update is live on which channel, rollout %, rollbacks).
  - **Assets** (JS bundles, images): content-addressed and immutable in the public R2 downloads bucket (`downloads.<domain>/ota/<sha256>`), so the server never serves large files.
- **Compatibility:** `runtimeVersion` uses the **fingerprint** policy (`@expo/fingerprint`, open source), so an update is only offered to binaries with matching native code.
- **Code signing:** manifests are signed using `expo-updates` code signing. The certificate is embedded in each app build, and the private key lives in the secrets manager. **Back it up:** losing it means no installed app accepts updates until a new store build ships.
- **Promotion:** `chainsaw ship` uploads the update once; the controller points `staging`, then `production`, at the **same update**. It's a database pointer change, nothing is rebuilt.
- **Rollout and rollback:**
  - Percentage rollouts are decided by the installation ID the client sends.
  - Rollback either points the channel back at the previous update, or sends the protocol's **`rollBackToEmbedded`** directive, which returns the app to the bundle it shipped with.
- **Failure mode:** if the update server is down, apps keep running their current update. Nothing breaks; updates just wait.

## Alternatives considered
- **EAS Update:** turnkey, but proprietary and hosted. Rejected per the owner.
- **xprem (formerly expo-open-ota):** MIT-licensed core (Go), implements the same Expo Updates protocol with the standard client. Paid extras (RBAC, SSO) live in its `ee/` directory. **The ready-made fallback:** if our own implementation stalls, swap it in without changing the app.
- **Xavia OTA:** MIT, same idea. A further alternative.
- **Hot Updater:** MIT, with native Cloudflare R2 + D1 support, but it **replaces** the `expo-updates` client with its own library. Rejected to stay on Expo's standard client and protocol.

## Consequences
- No OTA vendor or per-update fees. OTA promotion, rollouts and rollback live in the same controller and Releases console as everything else.
- We own a small but critical service. It needs conformance tests against the spec, plus an end-to-end test (install a staging build → publish → receive the update → roll back) in `chainsaw ship`.
- The update code-signing key joins the "unrecoverable, back it up" list with the Tauri updater key.
- EAS is still used only for **EAS Build/Submit**, and only where chosen (e.g. iOS builds without a Mac). Both can be replaced by local Xcode/Gradle builds and our own store-API submission steps.
