# Publishing

Per-target requirements and a release checklist. Store rules change often, so **check the current official guidelines before each first submission**. Everything here was accurate when written (late 2026) but may drift.

## Accounts (one-time)

| Account | Covers | Cost (verify) | Notes |
| --- | --- | --- | --- |
| Apple Developer Program | iOS **and** Mac App Store | $99/yr | Enrol as an organisation (needs a D-U-N-S number) if you want a company name on the listing. **Get the D-U-N-S number early** (free, can take up to ~30 days); it unlocks organization accounts on both Apple and Google |
| Google Play Console | Android | $25 one-time | **Use an organization account** (needs a legal entity + D-U-N-S number, same as Apple's organization account). Personal accounts created after 13 Nov 2023 must run a closed test with 12+ testers opted in for 14 consecutive days before production access; organization accounts are exempt (per Google scoping the rule to personal accounts; verify in Play Console when registering). |
| Microsoft Partner Center | Microsoft Store | Check current fee | Register the app as an EXE/MSI app |
| Expo (EAS) | Cloud builds, submit, OTA updates | Free tier → paid | Builds iOS without owning a Mac |
| AWS | SES (+ SNS) | Pay per use | SES starts in sandbox mode; request production access early (takes days) |
| PostHog | Analytics, errors | Generous free tier | Use EU or US cloud depending on where your users are (affects GDPR) |
| VPS provider | API, worker, Postgres, static sites | ~$10–40/mo | One server to start ([ADR 0008](decisions/0008-hosting.md)) |
| Domain + DNS | Everything | ~$10–20/yr | Cloudflare recommended. SES needs DKIM, SPF and DMARC records |

## Requirements every target shares

- [ ] **Privacy policy** and **terms** URLs (hosted on the marketing site).
- [ ] **In-app account deletion**: required by both Apple and Google. Must delete server data, not just log the user out.
- [ ] **Support URL / contact email.**
- [ ] **Sign in with Apple** offered wherever another third-party login (e.g. Google) is offered on Apple platforms.
- [ ] **Privacy disclosures:** Apple privacy "nutrition labels" plus an iOS privacy manifest (`PrivacyInfo.xcprivacy`), Google Play Data safety form. PostHog and other SDKs must be declared.
- [ ] **App Tracking Transparency** prompt *only* if you track users across other companies' apps or sites. First-party PostHog analytics normally doesn't need it. Re-check if ad SDKs are added.
- [ ] Store assets: icon, screenshots per device size, short and long description, keywords, age rating questionnaire.
- [ ] A demo account for app reviewers if the app needs login.

## iOS (App Store)

- **Build:** `eas build -p ios --profile production` (runs in the cloud, no Mac needed).
- **Submit:** `eas submit -p ios` → TestFlight → App Store review.
- **Signing:** EAS manages certificates and provisioning profiles.
- **Hotfixes:** EAS Update for JS-only changes (must stay within Apple's rules: no changing the app's core purpose). Native changes need a new store build.
- **Gotchas:** keep the build number increasing (EAS can auto-increment); reviewers test on iPad too unless iPad support is disabled.

## Android (Google Play)

- **Build:** `eas build -p android --profile production` (AAB).
- **Submit:** `eas submit -p android` → internal → closed → production tracks.
- **Signing:** Play App Signing; EAS holds the upload key.
- **Gotchas:** Play requires a minimum target API level that goes up every year, so stay on a current Expo SDK. On a personal account, the 12-tester / 14-day closed test is required before production (see table above). Organization accounts skip it.

## macOS (Mac App Store)

- **Build:** `apps/desktop` → `tauri build --bundles app --target universal-apple-darwin`. Needs a macOS machine or a GitHub Actions `macos` runner.
- **Package and upload:** produce a signed `.pkg` from the `.app` and upload it with Transporter / `xcrun altool` (or the App Store Connect API).
- **Signing:** "Apple Distribution" certificate for the app, "Mac Installer Distribution" certificate for the `.pkg`, plus a Mac App Store provisioning profile. Store these as CI secrets.
- **Requirements:** App Sandbox entitlement is required; declare only the entitlements you use (network client, user-selected files, etc.).
- **Gotchas:** Apple rejects apps that are "just a website" (Guideline 4.2), so the desktop app **bundles** the web build and should feel native: menus, keyboard shortcuts, window state. Store builds must not use Tauri's self-updater; the store handles updates.

## Windows (Microsoft Store)

- **Build:** `apps/desktop` → `tauri build` with `tauri.microsoftstore.conf.json` on a GitHub Actions `windows` runner.
- **Package:** Tauri produces EXE (NSIS) or MSI installers, not MSIX. Register the Store product as an EXE/MSI app.
- **Requirements:**
  - The WebView2 install mode must be **offline** (embedded) for Store builds.
  - The installer must support **silent install** (NSIS: `/S`).
  - Code-sign the installer (e.g. Azure Trusted Signing, or a standard code-signing certificate).
- **Hosting the installer:** the Store doesn't host EXE/MSI files. It downloads yours from the URL you submit on every install. Upload each signed installer to S3 at a per-version path that never changes ([ADR 0009](decisions/0009-windows-installers-on-s3.md)). A new version means a new URL and a resubmission.
- **Gotchas:** don't serve installers from the VPS (an outage would break Store installs), and don't use GitHub Releases on a private repo (files need a login). Store builds don't self-update; the store handles updates.

## Web

All three are static builds, copied to the VPS by the deploy workflow and served by Caddy (see [ADR 0008](decisions/0008-hosting.md)).

- **App:** `expo export -p web` → `app.<domain>`. Add a PWA manifest and icons.
- **Marketing site:** Astro static build → `<domain>`.
- **Admin:** Vite static build → `admin.<domain>`, with access limited to admins by the API (and optionally Cloudflare Access).
- **Gotchas:** set long-cache headers on hashed assets and no-cache on `index.html`; upload source maps to PostHog but don't serve them publicly.

## Release checklist (each release)

1. [ ] `main` is green (lint, typecheck, unit + integration tests, Playwright).
2. [ ] Bump `APP_VERSION` (semver). Build numbers auto-increment.
3. [ ] Run DB migrations on staging, then smoke-test staging.
4. [ ] Maestro critical flows pass on iOS + Android staging builds.
5. [ ] Build all targets in CI. Confirm source maps and native symbols were uploaded.
6. [ ] Run production DB migrations (backwards-compatible: expand first, contract in a later release, because old app versions stay installed for months).
7. [ ] Deploy the API (new image on the VPS), then web/admin, then submit to the stores. Rollback = redeploy the previous sha.
8. [ ] Watch the PostHog errors dashboard filtered by the new version for 24–48h.
9. [ ] Tag the release in git (`vX.Y.Z`), write release notes.

## Backwards compatibility rule

Mobile and desktop users update slowly, so **the API must keep serving the oldest supported app version.** The API reads an `x-app-version` header and can return `426 Upgrade Required` below a minimum version. The client handles that by showing a "please update" screen.
