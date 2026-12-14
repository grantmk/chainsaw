# The app on your phone: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An "On your phone" card on the Assistant's Run step that installs Android Studio, builds and installs the app's development copy on a plugged-in phone, and opens it connected to this computer over the cable, the same Wi-Fi, or a Cloudflare quick tunnel.

**Architecture:** A new Run-step part (`phone`) built on the existing `Runner` (`apps/assistant/server/run.ts`); the platform knowledge (where the Android SDK and Studio's Java live, parsing `adb devices`, the dev client's deep link, this computer's Wi-Fi address, the quick tunnels) lives in `apps/assistant/server/phone.ts` as small functions with injected programs so tests use fakes. The app learns its API address on a phone from where it was loaded (`hostUri`), unless a tunnel address is given.

**Tech Stack:** Expo SDK 58 + `expo-dev-client`; `adb` from Android Studio's SDK; `cloudflared` npm package (official binary); Vitest; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-14-app-on-your-phone-design.md`

## Global Constraints

- No Expo account, no Expo paid service, no paid tunnel (ADR 0020).
- The three connect buttons are always offered together; the tunnel is never shown as a fallback only.
- The owner never types commands: every action is a button; errors say in words what to do.
- TypeScript strict, no `any`; Zod for parsed shapes.
- Never leave a tunnel running after the app is stopped or the Assistant closes.
- Works on Windows (PowerShell), macOS and Linux: paths per OS, `.exe` on Windows.
- Work on `main`; `pnpm check` and the Assistant's e2e pass before every push; git text follows the git writing rule.

## Review Focus

1. A phone plugged in but USB debugging not yet allowed (`adb devices` shows `unauthorized`): the card says to tap Allow on the phone, not "no phone".
2. Two phones plugged in: the buttons use the first ready one and say which (model name).
3. Metro or the API not running when a connect button is pressed: `needs: ["dev"]` starts it first.
4. Windows firewall blocking the Wi-Fi path: the error names it and points to Cable or Tunnel.
5. Stopping "App, server and admin" or closing the Assistant while a tunnel runs: the tunnels stop.

---

### Task 1: Spike: the tunnel and the dev client's manifest (throwaway)

**Files:** none kept; findings into the ledger and the ADR (Task 6).

- [ ] Start `pnpm dev` for the app; start `cloudflared tunnel --url http://localhost:<RCT_METRO_PORT>` (via `npx cloudflared`); fetch the manifest through the tunnel with headers `expo-platform: android`, `accept: application/expo+json`. Record whether `launchAsset.url` uses the tunnel host, and with which port and protocol.
- [ ] Record whether `apps/app/app.config.ts` is re-read per manifest request (change an env-read file between two requests and compare `extra`).
- [ ] Decide from these: how Metro learns the tunnel address (`EXPO_PACKAGER_PROXY_URL` at Metro start, or the request host) and how the API tunnel address reaches `extra.apiUrl` (a file the config reads, `.chainsaw/phone.json`, gitignored, or an env var through `scripts/dev.ts`; note turbo's strict env mode filters undeclared env vars). Ledger the ruling.

### Task 2: The app finds its API on a phone, and carries the dev client

**Files:**
- Create: `apps/app/src/lib/api-url.ts`, `apps/app/src/lib/api-url.test.ts`
- Modify: `apps/app/src/lib/config.ts`, `apps/app/package.json` (add `expo-dev-client` with `npx expo install`, `vitest`, `"test": "vitest run"`), `apps/app/app.config.ts` (tunnel API address per Task 1's ruling)

**Interfaces:**
- Produces: `apiUrlFor(apiUrl: string, hostUri: string | undefined, os: string): string`

- [ ] **Failing tests** in `api-url.test.ts`:
  - `apiUrlFor("http://localhost:3000", "192.168.1.20:8081", "android")` → `"http://192.168.1.20:3000"`
  - `apiUrlFor("http://localhost:3000", "localhost:8081", "android")` → `"http://localhost:3000"` (cable)
  - `apiUrlFor("https://api-x.trycloudflare.com", "metro-x.trycloudflare.com", "ios")` → unchanged
  - `apiUrlFor("http://localhost:3000", "192.168.1.20:8081", "web")` → unchanged
  - `apiUrlFor("http://localhost:3000", undefined, "android")` → unchanged
- [ ] Run `pnpm --filter @chainsaw/app test`; expect FAIL (no module).
- [ ] Implement: replace the host only when the URL's host is `localhost`/`127.0.0.1`, the OS isn't web, and `hostUri` is given; keep the API's port. `config.apiUrl` uses it with `Constants.expoConfig?.hostUri` and `Platform.OS`.
- [ ] Tests pass; `pnpm --filter @chainsaw/app typecheck` passes; the web e2e (`pnpm --filter @chainsaw/app test:e2e`) still signs in.
- [ ] Commit: "App: development copy with expo-dev-client; API address taken from where a phone loaded the app"

### Task 3: Phone know-how, with fakes

**Files:**
- Create: `apps/assistant/server/phone.ts`, `apps/assistant/server/phone.test.ts`
- Modify: `apps/assistant/package.json` (add `cloudflared`)

**Interfaces:**
- Produces:
  - `androidTools({platform, homeDir, env, exists}): {sdk: string | null, adb: string | null, javaHome: string | null, studio: boolean}`: SDK at `ANDROID_HOME`, else `%LOCALAPPDATA%\Android\Sdk` / `~/Library/Android/sdk` / `~/Android/Sdk`; `adb` at `<sdk>/platform-tools/adb(.exe)`; Java at Studio's `jbr` (`C:\Program Files\Android\Android Studio\jbr`, `/Applications/Android Studio.app/Contents/jbr/Contents/Home`, `/snap/android-studio/current/jbr`, `/opt/android-studio/jbr`).
  - `parsePhones(adbDevicesL: string): Phone[]` with `Phone = {serial, state: "device" | "unauthorized" | "offline", model: string | null}`
  - `devClientLink(scheme: string, metroUrl: string): string` → `` `${scheme}://expo-development-client/?url=${encodeURIComponent(metroUrl)}` ``
  - `wifiAddress(interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): string | null`: first non-internal IPv4 on a private range, skipping virtual adapters (WSL, Hyper-V, Docker, VirtualBox, Tailscale `100.64/10`).
  - `class Tunnels { start(ports: {metro: string, api: string}): Promise<{metro: string, api: string}>; stop(): Promise<void>; urls(): {metro: string, api: string} | null }`: spawns two `cloudflared tunnel --url http://localhost:<port>` (binary path from the `cloudflared` package, installed on first use), resolves when each prints its `https://*.trycloudflare.com` address, rejects after 60 s with words.
- [ ] **Failing tests** (`phone.test.ts`): SDK found by env and by default path on each OS (fake `exists`); `adb devices -l` sample with one `device` (model `Pixel_8`), one `unauthorized`, header and blank lines; deep link encoding; Wi-Fi address picks `192.168.1.20` over `172.24.0.1 (vEthernet (WSL))` and `100.101.1.2 (Tailscale)`; `Tunnels` with a fake binary (a fixture script printing a trycloudflare line) resolves both URLs and `stop()` kills both; a fake that never prints rejects with "The tunnel didn't open within a minute".
- [ ] Run `pnpm --filter @chainsaw/assistant test -- phone`; expect FAIL.
- [ ] Implement; tests pass.
- [ ] Commit: "Assistant: Android tools, plugged-in phones, the dev client's link, Wi-Fi address and quick tunnels"

### Task 4: The "On your phone" part

**Files:**
- Modify: `apps/assistant/server/parts.ts` (new part `phone` after `dev`), `apps/assistant/server/run.ts` (only if Task 1's ruling needs `dev` restarted: add `restart(partId)`), `apps/assistant/server/app.ts` (stop tunnels on close), `apps/assistant/server/test-parts.ts` (fake phone part), `apps/assistant/server/run.test.ts` or a new `phone-part.test.ts`

**Interfaces:**
- Consumes: Task 3's functions; Task 1's ruling.
- Produces: part `phone`, kind `task`, title "On your phone", description "The app on your own phone. Changes show up on it as the code is saved." Actions:
  - `studio` "Install Android Studio" (available when `!studio`): `winget install --id Google.AndroidStudio -e --accept-package-agreements --accept-source-agreements` / `brew install --cask android-studio` / `sudo snap install android-studio --classic` is not runnable without a password: on Linux the card links developer.android.com/studio instead. Done: "Android Studio is installed. Open it once and press Next until it finishes: that downloads the Android tools."
  - `install` "Install on your Android phone" (primary; available when `adb` and a `device` phone): `pnpm --filter @chainsaw/app exec expo run:android --device <serial>` with `ANDROID_HOME`, `JAVA_HOME`, `APP_VARIANT=development`, `RCT_METRO_PORT`; `needs: ["dev"]`; then the cable open.
  - `cable` "Open over the cable", `wifi` "Open over Wi-Fi", `tunnel` "Open through a tunnel": always listed together when a phone is ready; `needs: ["dev"]`; cable: `adb -s <serial> reverse tcp:<metro> tcp:<metro>` and the same for the API port, then `adb -s <serial> shell am start -a android.intent.action.VIEW -d "<link>"` with `http://localhost:<metro>`; Wi-Fi: the link with `http://<wifiAddress>:<metro>`; tunnel: `Tunnels.start`, then the link with the Metro tunnel URL.
  - `stopTunnel` "Close the tunnel" (available while tunnels run).
  - `unavailable`: no SDK and Studio installed → "Open Android Studio once and press Next until it finishes: that downloads the Android tools."; no phone → "Plug your phone in with a cable, with USB debugging on (Settings → About phone → tap Build number seven times, then Settings → System → Developer options → USB debugging)."; `unauthorized` → "Tap Allow on your phone to let this computer reach it." Exception: `studio` must still show when Studio is missing, so the part returns `unavailable: null` then and only offers `studio`.
  - iPhone: on macOS only, `iphone` "Install on your iPhone" (`expo run:ios --device`) and the Wi-Fi/tunnel opens through `xcrun devicectl device process launch --device <id> --payload-url <link> <bundleId>.dev`; not built further here (no Mac to test), says so in the ledger.
- [ ] **Failing tests** with the fake part wiring (fake `adb` fixture printing a device list and recording its args): phone ready → actions `install, cable, wifi, tunnel` all present; unauthorized → the Allow notice; cable runs the two `reverse` calls then `am start` with the encoded localhost link; tunnel stop kills the fake tunnels; `close()` kills them too.
- [ ] Run; FAIL. Implement; PASS.
- [ ] Commit: "Run step: On your phone, with Install Android Studio, Install on your Android phone, and open over the cable, Wi-Fi or a tunnel"

### Task 5: The card in the browser

**Files:**
- Modify: `apps/assistant/e2e/run.spec.ts`, `apps/assistant/e2e/serve.ts` (fake phone part), `apps/assistant/src/steps/Run.tsx` only if the three connect buttons need grouping ("How your phone reaches this computer:")

- [ ] **Failing e2e:** the card shows "Install Android Studio" when tools are missing; with the fake phone, all three connect buttons are visible together; pressing "Open through a tunnel" shows "Close the tunnel".
- [ ] Implement any UI grouping; e2e passes; screenshot the card and look at it.
- [ ] Commit with Task 4 or as "Run step: On your phone card's buttons grouped".

### Task 6: For real on this computer, and the docs

- [ ] Android Studio via the card's button (already installed by winget: check the card notices it); owner runs Studio's wizard once.
- [ ] With the owner's phone plugged in: **Install on your Android phone**, then each of **Open over the cable**, **Open over Wi-Fi**, **Open through a tunnel**; sign in on the phone each way; record results.
- [ ] Tunnel without a phone: open the Metro tunnel's web URL in my browser and sign in.
- [ ] ADR 0044 "The development copy on a phone: cable, Wi-Fi or a quick tunnel, no Expo account"; `docs/STACK.md` rows (`expo-dev-client`, `cloudflared`, Android Studio); `docs/PLATFORMS.md` manual check 9 rewritten around the buttons; `docs/ROADMAP.md` item; `docs/DEBUGGING.md` gotchas found on the way; `.gitignore` for any phone state file.
- [ ] `pnpm check`, Assistant e2e; commit "Docs: the app on your phone"; push.
