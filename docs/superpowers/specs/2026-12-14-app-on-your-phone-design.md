# The app on your phone during development

> **As built:** the tunnel is the app's own named Cloudflare Tunnel (`dev.<domain>`, `dev-api.<domain>`), not a quick tunnel, and iPhone waits for a Mac; see [ADR 0044](../../adr/0044-development-copy-on-a-phone.md) for why.

## Intent

The person building an app can see it in a browser tab and a desktop window, but not on a phone, which is where most of its users will hold it. They should be able to put the app on their own phone from the Run step with a button, then see each change on the phone as the code is saved, with no commands, no QR code and no Expo account.

## Goals

- **Install on your Android phone** and, on a Mac, **Install on your iPhone**: a button on the Run step builds the development copy of the app (`.dev` bundle ID, "(Dev)" in its name, side by side with staging and production) and installs it on a phone plugged in with a cable.
- After the install, the app opens already connected to this computer; code changes reload on the phone.
- **Open on your phone** reconnects later without rebuilding (rebuild only when native code changes).
- Works when the phone and computer can't see each other on Wi-Fi: Android over the cable; any phone through a tunnel.
- The app on the phone talks to this computer's API server and signs in (codes in the test mailbox as usual).

## Non-goals

- Emulators and the iOS Simulator (a later card; same build, different target).
- Distributing development copies to other people's phones (that's the staging build, Phase 6).
- Any Expo paid service or Expo account ([ADR 0020](../../adr/0020-no-expo-paid-services.md)).

## Anti-goals

- A QR code or a URL the person has to type.
- A tunnel that needs a server already rented, or any paid tunnel.
- Leaving a tunnel open after the person stops the app.

## Constraints and facts found

- `expo-dev-client` is not yet a dependency of `apps/app`; it's Expo's own, free, needs no account.
- The development copy does **not** reliably find a computer on Wi-Fi by itself: without an Expo account it lists only servers it has opened before, and Metro here runs on each folder's own port, not 8081. So chainsaw opens it connected, with a link of the form `<scheme>://expo-development-client/?url=<metro url>` (the dev client's own deep link).
- Android: `adb reverse tcp:<port> tcp:<port>` for the Metro and API ports makes `localhost` on the phone reach this computer over the cable, on any network. Building needs the Android SDK and a JDK (Android Studio); not on this computer today.
- iPhone: building needs a Mac with Xcode and the person's Apple account for signing; there is no `adb reverse`, so the iPhone uses Wi-Fi or the tunnel.
- The app reads its API address from `extra.apiUrl` (`apps/app/app.config.ts`, from `API_URL`, `http://localhost:<port>`). On a phone over Wi-Fi `localhost` is the phone itself.
- The API listens on every interface; native sign-in is trusted by the app's scheme, not by host.

## Approaches

1. **Three ways to connect, the tunnel always offered alongside the others (chosen with the owner).** Cable (Android, `adb reverse`), same Wi-Fi, or a Cloudflare quick tunnel. The owner was explicit that the tunnel is an option the person always has, not a fallback shown only when Wi-Fi fails.
2. Wi-Fi only, relying on the dev client to discover the computer. Rejected: discovery doesn't work without an Expo account, and office/café Wi-Fi often blocks it.
3. A self-hosted open-source tunnel (frp, bore, sish, zrok) on the app's server. Rejected for now: the server may not be rented yet during early development, and it's one more thing to keep running.

## The design

**A new card on the Run step, "On your phone"** (a part like the others in `apps/assistant/server/parts.ts`, needing the "App, server and admin" part running). Buttons:

- **Install Android Studio** when it isn't on the computer (chosen with the owner over chainsaw installing a JDK and the SDK command-line tools itself: it's the standard path, ships its own Java, includes the emulator for later, and Expo finds its SDK in the default place). The button runs the package manager (`winget install Google.AndroidStudio` on Windows, `brew install --cask android-studio` on a Mac, the snap on Linux); the card then says "Open Android Studio once and press Next until it finishes", which downloads the SDK, and checks for the SDK at its default place. The build uses Studio's bundled Java (`jbr`) and the SDK path as `JAVA_HOME` and `ANDROID_HOME`, so nothing else needs setting.
- **Install on your Android phone** (`expo run:android --device`, variant development). Unavailable, with the reason, when Android Studio's SDK isn't set up yet or when no phone is plugged in ("Plug your phone in with a cable and allow USB debugging when it asks."; the card says how to turn USB debugging on).
- **Install on your iPhone**: only on a Mac with Xcode (`expo run:ios --device`); elsewhere the card says "An iPhone needs a Mac with Xcode to install the app."
- **Open on your phone**: Android: `adb reverse` for the Metro and API ports, then opens the deep link with `localhost`. iPhone: opens the deep link with this computer's Wi-Fi address (`xcrun devicectl … --payload-url`).
- **How your phone reaches this computer**: a choice on the card, always showing all three: **Cable** (Android only), **Same Wi-Fi**, **Tunnel** (works from anywhere, even a phone on mobile data). The choice is remembered for this app; **Open on your phone** uses it.
- The tunnel: starts two Cloudflare quick tunnels (Metro and API, no account, random `trycloudflare.com` addresses), restarts the app server so the phone gets the tunnel addresses, then opens the phone through them. Stopping the app stops the tunnels. `cloudflared` comes from the `cloudflared` npm package (it fetches the official binary); no Cloudflare account needed.

**The API address on a phone:** in development on a native device, `src/lib/config.ts` takes the host the app was loaded from (Metro's `hostUri`) when `apiUrl` points at `localhost`, so the same address works over the cable (`localhost`), on Wi-Fi (the computer's address) and through the tunnel (the API tunnel address passed as `API_URL` when Metro restarts).

**Progress and errors** in words on the card, through the existing runner ("Building the app for your phone (about ten minutes the first time)", "Installing on your phone", "Opening it on your phone"), errors explained (no phone, debugging not allowed, the phone's screen locked, Wi-Fi blocks the phone: "Your Wi-Fi keeps the phone from reaching this computer: choose Cable or Tunnel").

**Docs:** an ADR (development copy on a phone: cable, Wi-Fi, quick tunnel; no Expo account); `STACK.md` rows for `expo-dev-client` and `cloudflared`; `PLATFORMS.md` manual check 9 rewritten around the buttons, and a platform-check step if any part can run without a phone; `ROADMAP.md` Local development item.

## Testing

- Unit tests with fakes for `adb`, `xcrun`, `expo` and `cloudflared`: availability messages, the order of steps, the deep link built from the scheme and ports, tunnels stopped with the app.
- The API-address rule in `src/lib/config.ts`: localhost, LAN address, tunnel address, web unchanged.
- Assistant e2e: the card with Android tools missing and with a fake phone plugged in.
- The quick tunnel for real on this computer: start it, open the app's web build through the tunnel address in my browser, sign in.
- **Can't test here:** a real phone. This computer has no Android tools and no phone attached, and isn't a Mac. That stays manual check 9 for the owner, with exact buttons.

## Left to the builder

The card's wording beyond the lines above; how the runner restarts Metro for the tunnel; detection of a plugged-in iPhone (`xcrun devicectl list devices`).
