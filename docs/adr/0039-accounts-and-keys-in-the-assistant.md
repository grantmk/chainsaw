# 0039. Accounts and Keys in the Assistant: Infisical through its API, signed in with a machine identity kept in the OS keychain

- **Status:** Accepted; where the keys are kept is superseded by [0042](0042-keys-in-age-encrypted-file-per-app.md) (each app's own age-encrypted file, no Infisical)
- **Date:** 2026-12-12
- **Amends:** [0012](0012-agent-driven-provisioning.md). The secrets manager is now **Infisical** (accepted), and this ADR says how the bootstrap keys reach it. The rest of 0012's tooling (Pulumi, ensure-steps) is unchanged and still proposed.

## Context
The Assistant's steps 5 and 6 are **Accounts** (the services to sign up for, the slow ones first) and **Keys** (the high-privilege bootstrap keys provisioning runs on, listed in [PROVISIONING.md](../PROVISIONING.md#bootstrap-keys)). [0012](0012-agent-driven-provisioning.md) requires that keys live only in a secrets manager and never in chat or the repo. [0037](0037-owner-runs-everything-from-the-assistant.md) requires that the owner never types a command.

These facts were checked on 2026-12-12 against Infisical's live OpenAPI document (`app.infisical.com/api/docs/json`) and the source of its CLI (v0.45.21):
- **Secrets:** v4 is current.
  - `PATCH /api/v4/secrets/batch` with `mode: "upsert"` creates or updates several secrets at once.
  - Creating a secret that exists returns **400, not 409**.
  - `GET /api/v4/secrets?viewSecretValue=false` lists names without values.
  - A path's folder must exist first: `POST /api/v2/folders`.
- **Projects:** `GET/POST /api/v1/projects`. New projects get the environments `dev`, `staging` and `prod`.
- **Machine identities:** `POST /api/v1/auth/universal-auth/login {clientId, clientSecret}` returns a short-lived access token.
- **The CLI:**
  - `infisical init` now writes `.infisical.yaml`; `.infisical.json` is legacy.
  - The CLI is distributed through Homebrew, winget, Scoop, apt or rpm, or the npm package `@infisical/cli`. That package downloads its binary in a `preinstall` script.
- **Free tier:** 5 identities (people and machines together), unlimited projects, 3 environments.

## Decision
- **The Assistant talks to Infisical's REST API itself.** It doesn't depend on the Infisical CLI being installed, and nothing has to download a binary at install time.
- **It signs in as a machine identity.** The owner makes one in Infisical's web app (Universal Auth, with an organisation role allowed to create projects). They paste its client ID and client secret into the Keys step, and choose the region (US `app.infisical.com` or EU `eu.infisical.com`).
- **Those two values live in the OS keychain**, through `@napi-rs/keyring`: Keychain on macOS, Credential Manager on Windows, Secret Service on Linux. That package has prebuilt binaries per platform and no install scripts. The values are stored under service `chainsaw`, account `infisical`, and are shared by every app on this computer.
  - When no keychain is available (a headless Linux machine), they go in `~/.chainsaw/infisical.json` with mode 0600, and the page says so.
  - On Linux the entry **requires Secret Service**: `{ linux: { store: "secret-service" } }`. Without that option, the library quietly falls back to the kernel keyring, which forgets everything at reboot. With it, a missing Secret Service is an error, so the file is used instead.
  - The keychain is asked again on every read and write, never once at start-up. A keychain that's locked for a moment never hides a value kept in either place.
- **Check results belong to one project.** `.chainsaw/keys-check.json` records the project id. Results from another project, or for keys no longer saved, are dropped. Saves and checks run one at a time.
  - They never go in the repo or reach the page.
- **One Infisical project per app**, named after the app and found or created by its slug. Its id is written to `.infisical.yaml` (committed; no secret in it), in the CLI's format, so `infisical run` works later.
- **The bootstrap keys** go in environment `prod`, folder `/bootstrap`, under fixed names (the table in PROVISIONING.md).
  - The page sends a key straight to the Assistant's local server, which sends it to Infisical. It's never written to disk or logged, and never sent back to the page. The page only learns which names are stored.
- **Each key is checked by one read-only call** to its own service:
  - Cloudflare: token verify.
  - AWS: STS `GetCallerIdentity`, signed with AWS's own `@smithy/signature-v4`.
  - Hetzner: `/v1/locations`. DigitalOcean: `/v2/account`.
  - GitHub: the app's repo, where admin must be granted.
  - App Store Connect: `/v1/apps?limit=1`, with an ES256 token from `jose`.
  - Google: token exchange for the `androidpublisher` scope.
  - Microsoft: a client-credentials token for `manage.devcenter.microsoft.com`, then `/v1.0/my/applications?top=1`, where 404 means "no apps yet" and still counts as working.
  - PostHog: `/api/users/@me/`.

  Each result is saved without values in `.chainsaw/keys-check.json`. The Keys step is done when every key the app's destinations need has passed.
- **Accounts are a checklist filtered by destinations**, with sign-up links, costs and lead times, and D-U-N-S first.
  - An account counts as done when the owner ticks "I have this account" (stored with the Assistant's other progress in `.chainsaw/assistant.json`), or when its key has passed.
  - A tick is a statement about the world that no API can check before a key exists, so it's allowed here, unlike the other steps.
- **`chainsaw keys check`** runs the same checks for agents and provisioning. `chainsaw keys keychain-test` writes, reads and deletes a throwaway keychain entry, and runs in `platform-check`, so each OS proves the keychain works.

## Alternatives considered
- **The Infisical CLI's own login** (`infisical login` in a browser, then `infisical user get token`): this keeps no credential of ours. But it needs the CLI installed. Installing it from npm runs a download script, and the package managers differ on each OS. It also needs a terminal and a browser round trip that tests can't drive. Rejected for now. An owner who has the CLI can still use `infisical run` with the committed `.infisical.yaml`.
- **The machine identity in a git-ignored file** (like the Search Console key, [0038](0038-search-console-in-the-assistant.md)): this is simpler. But it would be a plaintext key to every bootstrap key, sitting in the project folder. Kept only as the no-keychain fallback, outside the repo.
- **SOPS + age:** rejected in 0012 (no audit log, no per-identity access).
- **`aws4fetch`** for signing: it's small, but it hasn't been released since 2024. AWS maintains `@smithy/signature-v4`.

## Consequences
- The owner does one human step in Infisical (making the identity) before any key can be saved. The Keys step shows the exact clicks.
- The identity uses one of the free tier's 5 identities.
- Search Console's key stays where 0038 put it until provisioning moves it into Infisical (Phase 7).
- `@napi-rs/keyring` is a native module. `platform-check`'s `keychain` step catches a platform where it fails to load.
