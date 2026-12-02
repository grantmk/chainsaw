# 0010. Desktop: store builds plus signed direct downloads from our website

- **Status:** Accepted (CI section superseded by [0017](0017-local-dev-and-builds-public-staging-prod.md): desktop builds run in `chainsaw ship`, macOS on a Mac (dev machine or Mac build host, [0019](0019-immediate-promotion-any-dev-os-any-server.md)) and Windows natively or cross-compiled; the updater key is backed up in Infisical + the offline `age` export ([0012](0012-agent-driven-provisioning.md)); extends [0009](0009-windows-installers-on-s3.md) from Windows Store installers to all desktop downloads and update files). Hosting section superseded by [0011](0011-cloudflare-r2-instead-of-s3.md): Cloudflare R2 + custom domain instead of S3 + CloudFront; same layout
- **Date:** 2026-11-30

## Context
Delivery channels are fixed as:

| Channel | Platform |
| --- | --- |
| Apple App Store | iOS |
| Google Play | Android |
| Mac App Store | macOS |
| Microsoft Store | Windows |
| **Direct download from our website** | macOS (signed + notarized) |
| **Direct download from our website** | Windows (signed) |

So each desktop OS ships **two flavours** of the same Tauri app: a store build and a direct build. They differ in signing identity, sandboxing, packaging and how they update.

## Decision

### One codebase, four desktop build flavours
`apps/desktop` keeps one `tauri.conf.json` (direct builds are the base) plus per-channel overlay configs:

| Flavour | Overlay config | Package | Signing | Updates |
| --- | --- | --- | --- | --- |
| `mac-direct` | (base) | Universal `.dmg` | **Developer ID Application** certificate, hardened runtime, **notarized + stapled** | **Tauri updater** (in-app) |
| `mac-app-store` | `tauri.appstore.conf.json` | Universal `.app` → signed `.pkg` | Apple Distribution + Mac Installer Distribution, provisioning profile, App Sandbox | Mac App Store (self-updating not allowed) |
| `windows-direct` | (base) | NSIS `.exe` | Authenticode (Azure Artifact Signing or an OV certificate) | **Tauri updater** (in-app) |
| `windows-store` | `tauri.microsoftstore.conf.json` | NSIS `.exe`, offline WebView2, silent install | Same Authenticode signing | **Tauri updater** (in-app). Microsoft's current guidance: the Store does not update EXE/MSI apps; the app must update itself |

Every build bakes in a `DISTRIBUTION_CHANNEL` constant (`ios-app-store`, `google-play`, `mac-app-store`, `mac-direct`, `windows-store`, `windows-direct`, `web`). It's sent with every analytics event, error and API request (`x-app-channel`), and it decides channel-specific behaviour:
- whether the updater runs
- where a "please update" screen sends the user (store page vs. in-app update)
- which payment path is shown (see Consequences)

### Auto-update (Tauri updater plugin)
- Update files are verified with a **separate Ed25519 signing key** (on top of OS code signing). Its public key is compiled into the app.
- **Back up the updater private key in two places** (password manager + GitHub secret). Lose it and every installed copy can never auto-update again.
- **Each channel has its own update feed:** `updates/<channel>/latest.json`. A Windows Store install must never "update" itself into the direct build.

### Hosting (S3, per [0009](0009-windows-installers-on-s3.md))
All desktop downloads and update files live in the S3 bucket, behind `downloads.<domain>` (CloudFront), never on the VPS:

```
downloads.<domain>/
├── mac/<version>/<App>_<version>_universal.dmg
├── windows/<version>/<App>_<version>_x64-setup.exe        # used by the website AND the Store listing
└── updates/
    ├── mac-direct/latest.json
    ├── windows-direct/latest.json
    └── windows-store/latest.json
```

- Version folders are immutable (never overwritten).
- `latest.json` files are the only mutable objects, served with a short cache lifetime.
- The website's **/download** page reads the same `latest.json` to show the current version and links. The updater and the website share one source of truth for "latest".

### CI
- One macOS runner job builds both `mac-direct` (sign → notarize via an App Store Connect API key → staple → DMG) and `mac-app-store` (.pkg → upload).
- One Windows runner job builds `windows-direct` and `windows-store`, signs both, uploads to S3 and updates the feeds.
- The release is only published (feeds updated) after all artifacts are uploaded.

## Alternatives considered
- **Direct downloads only, skip the desktop stores:** less work, but store discoverability and trust were explicitly wanted.
- **Store builds only:** rejected, because direct downloads were explicitly required.
- **Same build for both Windows channels:** possible, since both use the same updater and signing. Kept separate so the Store build gets offline WebView2 (a Store requirement) and analytics can tell the channels apart. Revisit if two Windows builds become a burden.
- **Sparkle (macOS) / WinSparkle / Squirrel:** mature updaters, but separate per OS. Tauri's built-in updater covers both with one feed format.
- **EV code-signing certificate for Windows:** since 2024 it no longer skips SmartScreen warnings, so it isn't worth the premium. Azure Artifact Signing (~$10/mo) is Microsoft's recommended route where you're eligible: organizations, or individuals in the USA/Canada. Otherwise use an OV certificate, which builds reputation the same way.

## Consequences
- **Windows SmartScreen will warn on new direct downloads for the first few weeks** after each new signing identity, until reputation builds. Expected; mention it on the download page.
- **Mac direct builds must be notarized**, or Gatekeeper blocks them. Notarization adds a few minutes to CI.
- **Keep `mac-direct` entitlements close to the sandboxed store build.** Behaviour differences between the two flavours are a classic source of "works on one, broken on the other" bugs.
- **Payments differ by channel:** iOS and Mac App Store builds must use Apple in-app purchase for digital goods, and Google Play builds use Play Billing. Direct builds (and, per Microsoft's policy for non-game apps, possibly the Windows Store build; verify) can use Stripe. The `DISTRIBUTION_CHANNEL` constant picks the path. See the payments module in ROADMAP.
- More secrets to manage:
  - Developer ID certificate
  - Mac App Store certificates + profile
  - App Store Connect API key
  - Windows signing credentials
  - Tauri updater key
