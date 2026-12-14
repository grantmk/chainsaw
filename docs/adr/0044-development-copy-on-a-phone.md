# 0044. The app's development copy on a phone: over the cable, Wi-Fi or the app's own Cloudflare tunnel

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

The person building an app could see it in a browser tab and a desktop window from the Run step, but not on a phone, where most of its users will hold it. `expo-dev-client` wasn't a dependency, and seeing the app on a device was only a manual check nobody had run. The owner never types commands ([0037](0037-owner-runs-everything-from-the-assistant.md)), so this had to be buttons, with no QR code and no address to type, and no Expo account or paid service ([0020](0020-no-expo-paid-services.md)).

These decisions came out of a conversation with the owner on 2026-12-14. They chose: Android Studio rather than chainsaw installing a JDK and the SDK command-line tools itself; and the tunnel **always offered** beside the cable and Wi-Fi, not as a fallback.

What we found while building it:

- The development copy does **not** find a computer on the Wi-Fi by itself without an Expo account: it lists only servers it has opened before. Each folder's Metro also runs on its own port, not 8081. So chainsaw opens the app already connected, with the dev client's own link, `<scheme>://expo-development-client/?url=<server>`, sent through `adb`.
- Metro builds the bundle address from the request's host **plus its own port** (`https://dev.example.com:8081/…` through a tunnel, which doesn't work). Started with `EXPO_PACKAGER_PROXY_URL`, it uses that address instead, and the manifest's `hostUri` becomes the tunnel host.
- Cloudflare's account-less **quick tunnels** refused the fourth request within a few minutes (429), a new random hostname didn't resolve on this computer for a while, and a random address changes every time, so a phone can't remember it.
- Cloudflare's free certificate covers one level of subdomain (`*.<domain>`), so `api.dev.<domain>` (named in earlier docs) wouldn't get HTTPS.

## Decision

1. **The app carries `expo-dev-client`.** The development copy (`.dev` bundle ID, "(Dev)" in its name) is built locally with `expo run:android`, as [0020](0020-no-expo-paid-services.md) already planned.
2. **An "On your phone" card on the Run step**, with buttons:
   - **Install Android Studio** (Windows `winget install Google.AndroidStudio`, macOS `brew install --cask android-studio`; on Linux the card links developer.android.com/studio). Then the card says to open Studio once and press Next until it finishes, which downloads the SDK. chainsaw finds the SDK at Studio's default place (or `ANDROID_HOME`) and builds with Studio's bundled Java (`jbr`), so nothing else is installed or configured.
   - **Install on your Android phone**: builds and installs the development copy on the plugged-in phone, then opens it over the cable.
   - **Open over the cable**, **Open over Wi-Fi**, **Open through the tunnel**: always offered together once the development copy is on the plugged-in phone (`pm list packages`); before that, **Install** and the tunnel. Each opens the `.dev` package by name and fails in words if the phone says it couldn't. Cable: `adb reverse` for the Metro and API ports, then the link with `localhost`; it works on any network. Wi-Fi: the link with this computer's address on its own network (virtual adapters such as WSL, Docker and Tailscale skipped). Tunnel: below.
   - The card says what to do next: install Studio, finish its first run, plug the phone in with USB debugging on (where to turn it on), or tap Allow on the phone.
3. **The API address on a phone** comes from where the phone loaded the app: `apiUrlFor` in `apps/app/src/lib/api-url.ts` swaps a `localhost` API address for the host in Metro's `hostUri`, keeping the API's port. Over the cable `hostUri` is `localhost` (forwarded). Loaded from `dev.<domain>` (the tunnel, no port), the API is `https://dev-api.<domain>`. In the browser nothing changes, so the tab on the computer, the admin and the API itself stay on `localhost` while the tunnel is open (sign-in cookies stay same-site).
4. **A "Tunnel to this computer" card: the app's own named Cloudflare Tunnel**, free, on the app's Cloudflare account, with the Cloudflare key already saved on the Keys step (the token now also needs Account · Cloudflare Tunnel · Edit).
   - `dev.<domain>` → this computer's Metro, `dev-api.<domain>` → its API. Set up idempotently by `ensureDevTunnel` in `tools/chainsaw/src/tunnel/dev-tunnel.ts`: one tunnel per app (`<slug>-dev`), its ingress set to this folder's ports on every start, and two proxied CNAMEs made the first time. A DNS record that already points somewhere else is left alone, and the card says so.
   - `cloudflared` comes from the `cloudflared` npm package (MIT), which fetches Cloudflare's own release on first use. The run token goes to it in `TUNNEL_TOKEN`, never on its command line or the page.
   - Opening the tunnel waits until `cloudflared` has connected, then restarts **App, server and admin** with `EXPO_PACKAGER_PROXY_URL` set to `https://dev.<domain>` (passed through Turborepo's `passThroughEnv`), for Metro only. Closing it restarts them without. If the tunnel drops by itself, the next start goes back to this computer, and the card offers **Close the tunnel** to restart them now. The Assistant closes the tunnel when it stops.
   - With no phone plugged in, **Open through the tunnel** still opens the tunnel and says to choose `https://dev.<domain>` in the development copy on the phone, which remembers it afterwards.
5. **iPhone later.** Building for an iPhone needs a Mac with Xcode and the owner's Apple account, and there was no Mac to build or test it on. A phone that already has the development copy can use the tunnel.

## Alternatives considered

- **Wi-Fi only, relying on the dev client to discover the computer**: it doesn't without an Expo account, and office or café Wi-Fi often blocks phones from each other.
- **Cloudflare quick tunnels** (no account, `trycloudflare.com`): rate-limited, slow to resolve, and a new address every time. Kept out.
- **A self-hosted tunnel** (frp, bore, sish, zrok, or Headscale with Tailscale) on the app's server: the server may not be rented yet during early development, and it's one more service to keep running.
- **chainsaw installing a JDK and Google's command-line tools itself** into `~/.chainsaw/android`: one setup wizard fewer, but our own copy of what Android Studio already maintains, and no emulator. The owner chose Studio.
- **Expo's `--tunnel`**: uses ngrok, and from SDK 58 the person's Expo account.
- **A QR code**: the owner didn't want one; the app opens already connected instead.

## Consequences

- An Android phone shows the app from the Run step with a cable and two buttons; changes show up as the code is saved.
- The tunnel needs the app's own domain on Cloudflare and the Cloudflare key saved. Until then the card says what's missing.
- Two computers running the same app's tunnel at once would both serve `dev.<domain>` (Cloudflare spreads requests between connectors). One computer at a time.
- Opening or closing the tunnel restarts the app's dev servers, which also reloads the browser tab.
- iPhone installs are still to do, on a Mac.
