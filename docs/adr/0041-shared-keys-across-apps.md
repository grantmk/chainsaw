# 0041. Account-wide keys are kept once and shared by every app on the computer

- **Status:** Superseded by [0042](0042-keys-in-age-encrypted-file-per-app.md)
- **Date:** 2026-12-12
- **Amends:** [0039](0039-accounts-and-keys-in-the-assistant.md) (where the Keys step saves each key; connecting a second app). Relaxes the "VPS projects per app" part of PROVISIONING.md's per-app isolation.

## Context

Each app is its own copy of chainsaw ([0031](0031-copied-template-with-ownership-split.md)) with its own Infisical project ([0039](0039-accounts-and-keys-in-the-assistant.md)). So a second app's Keys step started empty: the owner pasted the Infisical client ID and secret again (though the sign-in was already in the keychain under one entry for the whole computer), then every key again.

Most of those keys aren't about one app:
- Apple, Google Play and Microsoft keys cover the whole developer account.
- Cloudflare and AWS keys cover the account, and the PostHog personal key belongs to the person.
- A DigitalOcean token covers the account.
- A Hetzner token covers one Hetzner project. Keeping one project per app only isolated apps if their tokens were kept apart, but every token sits in the same Infisical behind the same identity.

Only the GitHub token is limited to one repository.

## Decision

- **Two Infisical projects per app's view:**
  - **"chainsaw shared keys"** (slug `chainsaw-shared-keys`), one for the whole Infisical organisation, holds every account-wide key.
  - **The app's own project** (`.infisical.yaml`) holds keys marked `scope: "app"`; today that is GitHub's.
  - Both use environment `prod`, folder `/bootstrap`, and the same names as before.
  - Saving, reading and checking go to whichever project a key belongs to.
- **The server provider is shared too.** The Hetzner key is now made in a Hetzner project called chainsaw, holding every app's servers, labelled by app when provisioning creates them.
- **Connecting a second app takes one button:**
  - When the keychain already holds an Infisical sign-in, the Keys step offers **Connect this app**. It makes the app's project, finds the shared one, writes `.infisical.yaml`, and checks every key.
  - The shared keys show **Works** at once, and only the GitHub key is asked for.
  - Pasting a different identity still works.
- **Check results stay per app** (`.chainsaw/keys-check.json`, tied to the app's project). A shared key is checked again in each app, because what it must do can differ by app (the GitHub check needs the repository; Microsoft only matters for some destinations).
- **Forget on this computer** removes the sign-in for every app on the computer. The page says so.

## Alternatives considered

- **Keep everything per app:** the most separation on paper, but no real separation, since one identity reads every project. It costs the owner a dozen pastes per app.
- **Infisical secret imports between projects:** imports link folders and environments within one project, not across projects, so a shared project read directly is simpler.
- **One Infisical project for every app's keys, GitHub tokens named per app:** mixes app-only secrets of different apps in one place, and the app's own runtime secrets (later) belong in its own project anyway.
- **A Hetzner project per app, with its own token:** kept the servers apart in Hetzner's console and on its invoice. Labels give the per-app view; the invoice is no longer split by app.

## Consequences

- A leaked shared key reaches every app. That was already true of what the keys can do (an Apple key covers the whole developer account); it's now also true of where they're kept.
- Rotating a shared key is done once and reaches every app. Each app shows the new result after its next **Check all keys**.
- All apps' servers sit in one Hetzner project: provisioning must label servers, firewalls and SSH keys with the app's slug and never touch another app's resources.
- Revoking access to one app alone means making that app its own Infisical identity and projects. That's possible, but not offered in the Assistant.
