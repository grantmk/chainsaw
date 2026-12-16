# Publishing

Per-target requirements and a release checklist. Store rules change often, so **check the current official guidelines before each first submission**. Everything here was accurate when written (late 2026) but may drift.

## Delivery channels

| Channel | Platform | Built by | Updates via |
| --- | --- | --- | --- |
| Apple App Store | iOS | Xcode + fastlane on a Mac (dev machine or Mac build host) | App Store + xprem OTA (JS fixes) |
| Google Play | Android | Gradle + fastlane (any OS) | Play + xprem OTA (JS fixes) |
| Mac App Store | macOS | Tauri, built on a Mac (dev machine or Mac build host) | Mac App Store |
| Microsoft Store | Windows | Tauri, built by `chainsaw ship` (Windows natively, or cross-compiled) | Tauri in-app updater (the Store doesn't update EXE/MSI apps) |
| Website download | macOS (signed + notarized DMG) | Tauri, built on a Mac (dev machine or Mac build host) | Tauri in-app updater |
| Website download | Windows (signed EXE) | Tauri, built by `chainsaw ship` (Windows natively, or cross-compiled) | Tauri in-app updater |

Desktop build flavours, signing and update feeds: [ADR 0010](adr/0010-desktop-direct-distribution.md).

## Accounts (one-time)

| Account | Covers | Cost (verify) | Notes |
| --- | --- | --- | --- |
| Apple Developer Program | iOS, Mac App Store **and** Developer ID (direct Mac downloads) | $99/yr | Enrol as an organisation (needs a D-U-N-S number) if you want a company name on the listing. **Get the D-U-N-S number early** (free, can take up to ~30 days); it unlocks organization accounts on both Apple and Google |
| Google Play Console | Android | $25 one-time | **Use an organization account** (needs a legal entity + D-U-N-S number, same as Apple's organization account). Personal accounts created after 13 Nov 2023 must run a closed test with 12+ testers opted in for 14 consecutive days before production access; organization accounts are exempt (per Google scoping the rule to personal accounts; verify in Play Console when registering). |
| Microsoft Partner Center | Microsoft Store | Check current fee | Register the app as an EXE/MSI app |
| Windows code signing | Direct + Store Windows installers | ~$10/mo (Azure Artifact Signing) or OV cert (~$150–500/yr) | Artifact Signing: organizations, or individuals in USA/Canada only. Otherwise an OV certificate. EV no longer skips SmartScreen, so don't pay for it |
| AWS | SES (+ SNS) only | Pay per use | SES starts in sandbox mode; request production access early (takes days) |
| Cloudflare | DNS + R2 (backups, desktop downloads + update feeds) | R2 free tier, then pay per GB stored; **no download fees** | Protect with hardware-key 2FA: it holds DNS, downloads and backups ([ADR 0011](adr/0011-cloudflare-r2-instead-of-s3.md)) |
| PostHog | Analytics, errors | Generous free tier | US or EU region set per app in `chainsaw.config.ts` (affects GDPR and the privacy policy) |
| A Linux server (any provider) | Staging + production, release controller, xprem (OTA) | ~$10–40/mo | One server to start ([ADR 0008](adr/0008-hosting.md)) |
| Domain | Everything | ~$10–20/yr | DNS on Cloudflare. SES needs DKIM, SPF and DMARC records |

## Requirements every target shares

- [ ] **Privacy policy** and **terms** URLs (hosted on the marketing site).
- [ ] **In-app account deletion**: required by both Apple and Google. Must delete server data, not just log the user out.
- [ ] **Support URL / contact email.**
- [ ] **Sign in with Apple** offered wherever another third-party login (e.g. Google) is offered on Apple platforms.
- [ ] **Privacy disclosures:** Apple privacy "nutrition labels" plus an iOS privacy manifest (`PrivacyInfo.xcprivacy`), Google Play Data safety form. PostHog and other SDKs must be declared.
- [ ] **App Tracking Transparency** prompt *only* if you track users across other companies' apps or sites. First-party PostHog analytics normally doesn't need it. Re-check if ad SDKs are added.
- [ ] Store assets: icon, screenshots per device size, short and long description, keywords, age rating questionnaire. The icon comes from the Assistant's Look step ([ADR 0045](adr/0045-look-step-icons-from-one-picture.md)). The app's agent takes the screenshots and frames them with `pnpm chainsaw frame` ([ADR 0046](adr/0046-store-screenshots-in-device-frames.md)): the newest device frame on the brand colour, at the size each store asks for (`app-store-iphone` 1320 × 2868, `app-store-ipad` 2064 × 2752, `play-phone` 1080 × 1920, `mac-app-store` 2880 × 1800), with an optional caption. Newer devices arrive with updates to `react-mockframe`.
- [ ] A demo account for app reviewers if the app needs login.

## iOS (App Store)

- **Build:** `chainsaw ship` → `expo prebuild` → Xcode via fastlane, on **a Mac** (the dev machine or the Mac build host) ([ADR 0020](adr/0020-no-expo-paid-services.md)).
- **Submit:** fastlane `pilot` → TestFlight → `deliver` submits for App Store review. Authenticated with the App Store Connect API key.
- **Signing:** certificates and profiles are created by provisioning through the App Store Connect API, kept in the app's keys file, and installed into a temporary keychain for each build.
- **Hotfixes:** OTA updates via xprem for JS-only changes (must stay within Apple's rules: no changing the app's core purpose). Native changes need a new store build.
- **Gotchas:** keep the build number increasing (`chainsaw ship` increments it); reviewers test on iPad too unless iPad support is disabled.

## Android (Google Play)

- **Build:** `chainsaw ship` → `expo prebuild` → Gradle (AAB), on any OS.
- **Submit:** fastlane `supply` → internal → closed → production tracks, authenticated with the Play service account.
- **Signing:** Play App Signing; the upload keystore is generated by provisioning and kept in the app's keys file (plus the offline backup).
- **Gotchas:** Play requires a minimum target API level that goes up every year, so stay on a current Expo SDK. On a personal account, the 12-tester / 14-day closed test is required before production (see table above). Organization accounts skip it.

## macOS (Mac App Store)

- **Build:** `apps/desktop` → `tauri build --bundles app --target universal-apple-darwin --config tauri.appstore.conf.json`. Runs on **a Mac** as part of `chainsaw ship`: your dev machine if it's a Mac, otherwise a Mac build host over SSH ([0017](adr/0017-local-dev-and-builds-public-staging-prod.md)); Apple's tools only run on macOS.
- **Package and upload:** produce a signed `.pkg` from the `.app` and upload it with Transporter / `xcrun altool` (or the App Store Connect API).
- **Signing:** "Apple Distribution" certificate for the app, "Mac Installer Distribution" certificate for the `.pkg`, plus a Mac App Store provisioning profile. Kept in the app's keys file.
- **Requirements:** App Sandbox entitlement is required; declare only the entitlements you use (network client, user-selected files, etc.).
- **Updates:** through the Mac App Store only. The Tauri updater is **disabled** in this flavour (Apple doesn't allow self-updating store apps).
- **Gotchas:** Apple rejects apps that are "just a website" (Guideline 4.2), so the desktop app **bundles** the web build and should feel native: menus, keyboard shortcuts, window state.

## macOS (direct download from our website)

- **Build:** same Mac, base config → universal `.dmg`.
- **Signing:** **Developer ID Application** certificate (not the App Store certificates) + hardened runtime.
- **Notarization:** submit to Apple's notary service (Tauri does this when `APPLE_API_KEY`/`APPLE_API_ISSUER` credentials are set; use an App Store Connect API key, not an Apple ID password), then staple the ticket. Un-notarized apps are blocked by Gatekeeper.
- **Hosting:** `downloads.<domain>/mac/<version>/…dmg` on Cloudflare R2 ([ADR 0010](adr/0010-desktop-direct-distribution.md), [ADR 0011](adr/0011-cloudflare-r2-instead-of-s3.md)).
- **Updates:** Tauri updater reads `updates/mac-direct/latest.json`. Every update file is signed with the Tauri updater key.
- **Gotchas:** keep entitlements close to the sandboxed store build so both behave the same. Test the downloaded DMG on a clean Mac (or a fresh user account) before announcing: quarantine/Gatekeeper behaviour only shows up on a real download.

## Windows (Microsoft Store)

- **Build:** `apps/desktop` → `tauri build --config tauri.microsoftstore.conf.json`, built natively on Windows, or **cross-compiled from macOS/Linux** (NSIS + `cargo-xwin`; experimental in Tauri, so the fallback is a Windows VM). Signed with `jsign`.
- **Package:** Tauri produces EXE (NSIS) or MSI installers, not MSIX. Register the Store product as an EXE/MSI app.
- **Requirements:**
  - The WebView2 install mode must be **offline** (embedded) for Store builds.
  - The installer must support **silent install** (NSIS: `/S`).
  - Code-sign the installer (see Windows code signing in the accounts table).
- **Hosting the installer:** the Store doesn't host EXE/MSI files. It downloads yours from the URL you submit on every install. Upload each signed installer to the R2 downloads bucket at a per-version path that never changes (bucket-locked; [ADR 0011](adr/0011-cloudflare-r2-instead-of-s3.md)). A new version means a new URL and a resubmission.
- **Updates:** Microsoft's current guidance is that the Store **does not** update EXE/MSI apps for existing users; the app must update itself. So this flavour runs the Tauri updater against its **own** feed, `updates/windows-store/latest.json`. (Microsoft announced Store-delivered Win32 updates in 2025; re-check if that has shipped.)
- **Gotchas:** don't serve installers from the VPS (an outage would break Store installs), don't use GitHub Releases on a private repo (files need a login), and never use R2's rate-limited `r2.dev` URL; always use `downloads.<domain>`.

## Windows (direct download from our website)

- **Build:** same machine, base config → NSIS `.exe` (WebView2 via the small download bootstrapper).
- **Signing:** Authenticode, with Azure Artifact Signing or an OV certificate.
- **Hosting:** `downloads.<domain>/windows/<version>/…exe` on Cloudflare R2 (the same file the Store listing points to).
- **Updates:** Tauri updater reads `updates/windows-direct/latest.json`.
- **Gotchas:** **SmartScreen shows "Windows protected your PC" on new downloads for the first few weeks** while reputation builds, even when signed. That's expected; say so on the download page. Reputation is tied to the signing identity, so don't change certificates casually.

## Website download page

`<domain>/download` (a WordPress page with a small script) detects the visitor's OS and offers: the store badge(s) **and** the direct download. Version and file links come from the same `updates/*-direct/latest.json` the updater uses, so the website and the updater always agree on "latest".

## Web

The web app and admin are static builds packaged as small nginx images and deployed by Kamal ([ADR 0022](adr/0022-kamal-deploys.md)). The marketing site is WordPress.

- **App:** `expo export -p web` → `app.<domain>`. Add a PWA manifest and icons.
- **Marketing site:** WordPress at `<domain>`, edited live; theme/plugins ship with `chainsaw ship` ([0021](adr/0021-wordpress-marketing-site.md)).
- **Admin:** Vite static build → `admin.<domain>`, with access limited to admins by the API (and optionally Cloudflare Access).
- **Gotchas:** set long-cache headers on hashed assets and no-cache on `index.html`; upload source maps to PostHog but don't serve them publicly.

## Releases are automatic

Releases flow through the pipeline in [ENVIRONMENTS.md](ENVIRONMENTS.md): `chainsaw ship` → staging → production immediately after smoke tests, with tests, health checks, staged rollouts and automatic rollback. Production artifacts are the ones tested in staging. Store submissions, Play track promotion, phased releases, OTA updates, desktop feeds and Partner Center submissions are all done by the pipeline.

**What still needs a human:**
- Approving **destructive migrations** (tagged `-- chainsaw:destructive`).
- Changing `promotion.config.ts` (rollout steps, health thresholds, approvals).
- Responding to **store review rejections** (the pipeline reports them and holds that store's track).
- Store-side one-off steps listed in [PROVISIONING.md](PROVISIONING.md) (e.g. new Apple agreements).

**Each release still requires (enforced by `chainsaw ship` and the release controller, not by hand):**
- Version bumped (semver), build numbers auto-incremented, release tagged `vX.Y.Z` with generated notes.
- Source maps + native symbols uploaded; Mac DMG notarized; Windows installers signed.
- Migrations backwards-compatible (expand first, contract in a later release).
- Desktop update feeds published last, after every file is on R2.

## Backwards compatibility rule

Mobile and desktop users update slowly, so **the API must keep serving the oldest supported app version.** The API reads an `x-app-version` header and can return `426 Upgrade Required` below a minimum version. The client handles that by showing a "please update" screen (built). ⏳ Planned: store builds link to their store page; direct desktop builds start the in-app updater.
