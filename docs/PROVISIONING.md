# Provisioning: an agent sets everything up

The core idea of chainsaw: **you hand an AI agent a set of high-privilege API keys, and it sets up every service for a new app wherever an API makes that possible.** You only do what no API allows: accounts, legal identity, payments, and questions where you are legally attesting to the answers.

This doc is the analysis behind that: what can be automated per service, which keys are needed, what stays human, and how to do it without the keys becoming a liability. The decision record is [ADR 0012](adr/0012-agent-driven-provisioning.md).

## The reality in one paragraph

**Infrastructure** (Cloudflare, the server, AWS SES, GitHub, PostHog) can be **fully automated** once the accounts exist. **App stores** can be automated for **all recurring work**: certificates, builds, uploads, metadata, screenshots, testers, submission, rollout. Each store still has a **one-time set of human steps per account and per app**, because the API doesn't exist for those steps (creating the app record) or because you are legally attesting to something (privacy labels, content ratings, tax and banking). The agent's job on those steps is to **prepare everything, tell you exactly what to click or paste, wait, check through the API that it's done, and carry on.**

## Three kinds of work

| | Meaning |
| --- | --- |
| 🤖 **Agent** | Fully automated with an API key. No human involved. |
| 🤝 **Agent-assisted** | The agent prepares everything (drafted answers, exact values, links). You do a 2FA login, paste, or click once. The agent checks the result. |
| 🧍 **Human-only** | Identity, legal, money, or attestation. The agent can only remind you and check afterwards. |

Separately, some 🤖 actions are **gated**: the agent can do them but must stop and get your explicit approval first (see [Approval gates](#approval-gates)).

## Per-service analysis

### Cloudflare: 🤖 almost entirely
| Task | Kind |
| --- | --- |
| Create account, add payment method | 🧍 |
| Buy the domain | 🧍 |
| Create the bootstrap API token | 🧍 |
| Zone settings (SSL mode, HSTS, etc.) | 🤖 |
| DNS records: VPS A/AAAA, SES DKIM/SPF/DMARC/MAIL FROM, verification TXT records | 🤖 |
| R2 buckets (`downloads` + `media` public on custom domains; `backups`, xprem storage and Pulumi state private), lifecycle rules | 🤖 |
| R2 **bucket locks** | 🤖 **gated** (permanent) |
| Cache rules, Cloudflare Access for the admin panel | 🤖 |
| Mint narrowly scoped tokens for `chainsaw ship`, the server and backups | 🤖 |

### Server (any provider): 🤖 entirely after the account
| Task | Kind |
| --- | --- |
| Account, payment, API token | 🧍 |
| Create server, SSH key, cloud firewall, enable snapshots | 🤖 **gated** (costs money) |
| Bootstrap via cloud-init: deploy user, ufw, unattended upgrades, Docker | 🤖 |
| First Kamal setup (`kamal setup`): kamal-proxy with Cloudflare origin certificates, accessories, backup job | 🤖 |

### AWS (SES + SNS only): 🤖 mostly; production access needs a human at AWS
| Task | Kind |
| --- | --- |
| Account, payment, bootstrap IAM credentials (never root keys) | 🧍 |
| SES domain identity + DKIM, with records written to Cloudflare automatically | 🤖 |
| Custom MAIL FROM, configuration set, SNS topic → API bounce webhook | 🤖 |
| A sending-only IAM user (`ses:SendEmail`) for the API | 🤖 |
| **Request SES production access** (`PutAccountDetails`) | 🤖 submits, then 🧍 AWS reviews (days; may ask follow-up questions by email) |

### GitHub: 🤖 entirely after the account
| Task | Kind |
| --- | --- |
| Account, bootstrap token | 🧍 |
| The app's own repo (`origin`), with the template kept as `upstream` | Done earlier, by the Assistant's GitHub step with the owner's `gh` login ([ADR 0030](adr/0030-each-app-its-own-github-repo.md)) |
| Branch protection | 🤖 |
| Read-only deploy key for the server (if it ever needs to fetch code; normally it only receives built artifacts) | 🤖 |

### PostHog: 🤖 entirely after the account
| Task | Kind |
| --- | --- |
| Account, personal API key | 🧍 |
| Region (US or EU): read from `chainsaw.config.ts`, asked when the app is set up | 🤖 |
| Create development, staging and production projects, read their project keys | 🤖 |
| Turn on error tracking / session replay, set input masking | 🤖 |
| Default dashboards, feature flags (kill switches) | 🤖 |

### Google Search Console: 🤖 after the Google Cloud project ([ADR 0036](adr/0036-search-console-keywords.md))
| Task | Kind |
| --- | --- |
| Enable the Search Console API and the Site Verification API in the Google Cloud project | 🤖 (🧍 two links to click if the key can't enable APIs) |
| Service account `search-console-reader`; its key in the secrets manager as `GOOGLE_SEARCH_CONSOLE_KEY` | 🤖 |
| Verify the Domain property `sc-domain:<domain>` with a DNS TXT record in Cloudflare; the service account and the owner's Google account as owners | 🤖 |
| Submit the site's sitemap (`https://<domain>/wp-sitemap.xml`) | 🤖 |
| Without a Google Cloud key: add the Domain property in Search Console and the service account's email under Users and permissions (the agent writes the TXT record) | 🧍 |
| Until Phase 7: you make the key in Google Cloud and choose it in the Assistant's **Search terms** step, which keeps it git-ignored in `.chainsaw/secrets/` and links to every Google page you need ([ADR 0038](adr/0038-search-console-in-the-assistant.md)). Organizations created on or after 2024-05-03 block service-account keys by default; there, use the step's **Use a Search Console export** button | 🧍 |
### Your local machine (development + builds): 🤖 (any OS; Apple builds need a Mac or a Mac build host)
| Task | Kind |
| --- | --- |
| Install toolchain versions (Node via `.nvmrc`, Rust via `rust-toolchain.toml`, Docker, Xcode command-line tools, Android SDK, Maestro) | 🤖 (Xcode itself from the App Store: 🧍) |
| Local Docker services (Postgres, Mailpit); dev secrets from the app's keys file | 🤖 |
| Optional Cloudflare Tunnel (`dev.<domain>` and `dev-api.<domain>` → your machine; the Run step's **Tunnel to this computer**, [0044](adr/0044-development-copy-on-a-phone.md); the Cloudflare token needs Account · Cloudflare Tunnel · Edit) | 🤖 |
| Signing material for local builds (Apple certificates, installed into a temporary keychain per build; Windows signing credentials; Tauri updater key) | 🤖 from the secrets manager; the updater key backup is confirmed by you |

### The release controller (on the public server): 🤖
| Task | Kind |
| --- | --- |
| Deploy the release controller, its `ops` database, the private Docker registry and xprem (OTA, with R2 storage + code-signing key) as Kamal accessories | 🤖 |
| Each environment's secrets pushed from the app's keys file to its server over SSH | 🤖 |
| A ship token for your machine (uploads candidates to the controller and registry) | 🤖 |

### Mobile build credentials (no Expo services): 🤖
| Task | Kind |
| --- | --- |
| iOS distribution certificates + provisioning profiles via the App Store Connect API, kept in the app's keys file | 🤖 |
| Android upload keystore, kept in the app's keys file | 🤖 (you confirm the offline backup) |
| fastlane configuration (API-key auth for App Store Connect and Play) | 🤖 |

### Apple (App Store + Mac App Store + Developer ID): the most human steps
| Task | Kind |
| --- | --- |
| Developer Program enrolment, organisation verification (D-U-N-S) | 🧍 |
| **Accept agreements** (and every future agreement update, which blocks the API until accepted), Paid Apps agreement, tax, banking | 🧍 |
| Create the **App Store Connect API key** (Admin) | 🧍 |
| Bundle IDs + capabilities (incl. Sign in with Apple capability) | 🤖 |
| Distribution certificates, provisioning profiles | 🤖 |
| Developer ID certificate (direct Mac downloads) | 🤖 likely, but may need the Account Holder in the web UI; verify on first run |
| **Create the app record** (no API exists, as of late 2026) | 🤝 the agent creates the bundle ID and gives you exact field values. You click Create, or run one fastlane command that asks for your Apple ID and 2FA |
| **App privacy "nutrition labels"** (not in the official API) | 🤝 the agent drafts answers by analysing the code and SDKs. You review, then paste them or run one fastlane command with your Apple ID |
| Sign in with Apple key + Services ID; APNs key (if push) | 🧍 create and download `.p8` (keys aren't in the API). The agent tells you exactly what to create, then stores the key |
| Metadata, screenshots, age rating, TestFlight groups and testers | 🤖 |
| Notarization of direct Mac builds (`notarytool` with the API key) | 🤖 |
| **Submit for review / release** | 🤖 **gated** |

### Google Play: one-time human steps, then 🤖
| Task | Kind |
| --- | --- |
| Developer account, organisation verification | 🧍 |
| Google Cloud project + service account | 🤖 (if Google Cloud credentials are provided), otherwise 🧍 |
| **Invite the service account** in Play Console → Users & permissions | 🧍 |
| **Create the app** in Play Console (no API exists) | 🤝 the agent gives exact values |
| **Content rating questionnaire, app content declarations** (target audience, ads, app access) | 🤝 the agent drafts answers; you submit (attestation) |
| Data safety form | 🤖 via the API, but you review the drafted answers first (attestation) |
| Store listing, screenshots, tracks, testers, first and later uploads | 🤖 |
| Google OAuth consent screen + client IDs (Sign in with Google) | 🧍 (no public API for consumer OAuth clients). The agent gives exact values |
| **Promote to production / rollout %** | 🤖 **gated** |

### Microsoft Store + Windows signing: one-time human steps, then 🤖
| Task | Kind |
| --- | --- |
| Partner Center account; associate an Entra ID app for API access | 🧍 |
| **Reserve the app name**, age rating (IARC) questionnaire | 🧍 / 🤝 |
| **Code-signing identity validation** (Azure Artifact Signing or OV certificate purchase) | 🧍 |
| Artifact Signing account + certificate profile (after validation) | 🤖 |
| Submission updates: installer URL, listing, screenshots (MSI/EXE submission API) | 🤖 |
| **Submit to the Store** | 🤖 **gated** |

### Generated secrets: 🤖 creates them, 🧍 confirms the backup
Tauri updater key, OTA update code-signing key, Android upload keystore, database passwords, session secrets, R2 tokens, the IAM sending user. The agent generates each, stores it in the secrets manager, and pushes it to wherever it's needed (GitHub/EAS/VPS). For keys whose loss is unrecoverable (**Tauri updater key**, **OTA code-signing key**, Android upload keystore), the agent stops until you confirm a second copy exists.

## The irreducible human checklist

Once per **you** (shared across all apps):
1. Legal entity + **D-U-N-S number** (start first; can take ~30 days).
2. Create accounts and add payment methods:
   - Apple Developer
   - Google Play Console
   - Microsoft Partner Center
   - AWS
   - Cloudflare
   - VPS provider
   - PostHog
   - GitHub
3. Turn on hardware-key 2FA everywhere it's supported.
4. Windows signing identity validation.
5. Apple agreements, tax, banking.
6. Create the bootstrap keys (list below) and put them in the secrets manager.

Once per **app** (the agent guides each step and checks it afterwards):
1. Buy the domain.
2. Apple: create the app record; app privacy labels; Sign in with Apple key/Services ID (and APNs key if push).
3. Google: create the app; content rating + app content declarations; OAuth consent screen + clients.
4. Microsoft: reserve the name; age rating.
5. Answer AWS if it follows up on the SES production access request.
6. Approve each gated action when asked.

Everything else is the agent's job.

## Bootstrap keys

These are the high-privilege keys you provide. Each one is used to **mint narrower credentials** for day-to-day use, and only stays active as long as necessary.

| Service | Bootstrap credential | What the agent mints from it for builds/runtime |
| --- | --- | --- |
| Cloudflare | Account API token with *API Tokens: Edit* + zone/R2/Access permissions | Zone-scoped DNS token; per-bucket R2 tokens (`chainsaw ship` downloads-write, server backups-write, restore backups-read) |
| AWS | IAM user limited to SES, SNS and creating IAM users under a fixed path (never root keys) | Sending-only IAM user for the API |
| VPS | Project API token | None needed after setup (deploys use SSH keys) |
| GitHub | Fine-grained token or GitHub App with admin on the app repo (the one `origin` names) | Nothing long-lived: the server receives built artifacts from `chainsaw ship`, not code from GitHub. No GitHub token on any server |
| Apple | App Store Connect API key, **Admin** role (`.p8` + key ID + issuer ID) | A lower-role (**App Manager**) key for `chainsaw ship` where it suffices |
| Google | Service account JSON (Play Console permissions; its Google Cloud project also serves Search Console) | Same service account, release-manager permissions only; a read-only Search Console reader key |
| Microsoft | Entra app (tenant ID, client ID, secret) linked to Partner Center; Azure service principal for Artifact Signing | Signing-only principal for `chainsaw ship` |
| PostHog | Personal API key with project-write scopes | Per-project public keys (non-secret); a scoped key for source-map upload |

The server key also reads the provider's price list for the Assistant's Servers step (Hetzner `/v1/locations`, `/v1/server_types`, `/v1/pricing`; DigitalOcean `/v2/regions`, `/v2/sizes`), and the choice is saved as `hosting` in `chainsaw.config.ts` for provisioning to create ([ADR 0040](adr/0040-servers-step-live-catalogue.md)).

### Where they're kept

The Assistant's **Keys** step saves each one under these names into the app's own encrypted file in this computer's key store, `~/.chainsaw/keys/<slug>.age`, which only this computer's age key opens ([ADR 0042](adr/0042-keys-in-age-encrypted-file-per-app.md), [ADR 0043](adr/0043-central-key-store-per-computer.md)). Every copy of chainsaw on the computer reads that one folder, and each app has its own file; the age key is the only thing apps share. The Keys step can move the folder into Dropbox, OneDrive, iCloud Drive or Google Drive, which then backs up files it can't read, and it shows a sync service's conflicted copies for you to settle. Each is checked with one read-only call ([ADR 0039](adr/0039-accounts-and-keys-in-the-assistant.md)). `pnpm chainsaw keys check` runs the same checks. Keys whose destinations the app doesn't have aren't asked for.

| Key | Names in the keys file | Checked with |
| --- | --- | --- |
| Cloudflare | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | token verify (account tokens, `cfat_…`, on the account's own endpoint) |
| AWS | `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | STS `GetCallerIdentity`; root keys are refused |
| Hetzner or DigitalOcean (one is enough) | `HCLOUD_TOKEN` / `DIGITALOCEAN_TOKEN` | `GET /v1/locations` / `GET /v2/account` |
| GitHub | `GITHUB_TOKEN` | `GET /repos/{origin}` must show admin (just `GET /user` before the GitHub step) |
| Apple | `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_PRIVATE_KEY` | ES256 token, `GET /v1/apps?limit=1` |
| Google Play | `GOOGLE_PLAY_SERVICE_ACCOUNT` | token exchange for `androidpublisher` (Play access itself is checked once the listing exists) |
| Microsoft | `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` | client-credentials token, then `GET /v1.0/my/applications?top=1` (404 means no apps yet, and counts as working) |
| PostHog | `POSTHOG_PERSONAL_API_KEY` | `GET /api/users/@me/` in the app's region |

**This computer's age key** is made on the Keys step and kept in the OS keychain (or owner-only `~/.chainsaw/age-key.txt` without one). The page shows it once as the **recovery key** and saves no key until you say you've kept it somewhere safe (a password manager, or paper). On a new computer, press **Restore** with the recovery key, then choose the same synced folder. Lose the computer with the store not synced, or lose the recovery key, and every key has to be made again.

We checked Infisical first and moved away from it: Infisical Cloud decrypts secrets on its own servers, bringing your own key is Enterprise-only, and the free plan allows 5 identities, people and machines together (checked 2026-12-12).

## Approval gates

The agent **must stop and ask** before any action that is costly, public, or hard to undo:
- **Spending money:** creating servers, buying certificates, paid plan upgrades.
- **Going public outside the pipeline:** submitting to any store, releasing to production, changing rollout %, publishing a production OTA update or desktop feed **by hand**. Releases through the automated pipeline are pre-approved by `promotion.config.ts` ([ENVIRONMENTS.md](ENVIRONMENTS.md), [ADR 0013](adr/0013-environments-and-automatic-promotion.md)). Changing that file is the approval.
- **Permanent:** R2 bucket locks, deleting anything, rotating a key that's in use.
- **Production DNS:** changing records on a live domain.
- **Real people:** sending email to real users or testers.

Everything else (creating, reading, configuring, staging deploys) runs without asking, as long as it's **idempotent**: running provisioning twice changes nothing the second time.

## Security analysis: why the keys need guardrails

Together, these keys amount to **total control of the business**. A leaked set means an attacker could:
- push a malicious update to every user through the stores, the OTA server (xprem), or the desktop updater
- sign malware with your Apple/Microsoft identity
- take over your DNS (and with it email and TLS)
- read the database and backups
- run up costs

The design therefore assumes keys **will** be targeted.

1. **Keys never enter the chat or the repo.** They live in the app's **age-encrypted keys file**, and the provisioning tool reads them at runtime ([ADR 0042](adr/0042-keys-in-age-encrypted-file-per-app.md)). Chat transcripts are stored and shouldn't be treated as a secret store. In Claude Code cloud sessions, simple bearer-token APIs can alternatively use the environment's network credentials, which the proxy injects so the agent never sees the value.
2. **Bootstrap, then step down.** The high-privilege keys mint narrowly scoped credentials. Your machine's build steps and the server only ever hold the scoped ones. Bootstrap keys stay in the secrets manager, used only during provisioning sessions, and are **rotated after initial setup**.
3. **Declarative, previewed changes.** The agent doesn't improvise API calls. It runs the provisioning code in this repo. Infrastructure changes show a preview (diff) before applying, and gated steps wait for approval.
4. **Prompt-injection hygiene.** A session holding bootstrap keys does **only provisioning**: no browsing arbitrary websites, no reading untrusted issues or emails. Untrusted text is the main way an agent gets tricked into misusing credentials.
5. **Audit trail.** Every change the provisioning tool makes is appended to a log (no secret values). Cloudflare and AWS keep their own audit logs (CloudTrail) on top.
6. **Human accounts stay locked down.** API keys bypass 2FA, so the accounts that create them need hardware-key 2FA. Revoke any key you're not using.
7. **Every app separate:** its own keys file, Cloudflare zone, R2 buckets, PostHog project, repository, server provider project and database, so one app's credentials can't touch another's. Only this computer's age key is shared ([ADR 0042](adr/0042-keys-in-age-encrypted-file-per-app.md)).

## How a provisioning run works

Built so far ([ADR 0047](adr/0047-provision-step-ensure-steps.md)): the Assistant's **Provision** step, and the same code as a command for the agent:

```
pnpm chainsaw provision                                    # check: what exists, what will change, what needs you
pnpm chainsaw provision --apply                            # do it, stopping at gates and at steps waiting on you
pnpm chainsaw provision --apply --approve "<gate id>"      # go ahead with one gate, on exactly the terms printed
```

The steps so far, in order. Each finds what exists by its name (`<slug>-production`, `<slug>-deploy`, the firewall `<slug>`), so running again only makes what's missing:

| Step | Kind | What it does |
| --- | --- | --- |
| Your domain on Cloudflare | 🤝 | Adds the zone (free), then waits until you change the nameservers at the registrar to the two it shows |
| Deploy key | 🤖 | An ed25519 SSH key, kept in the app's keys file as `DEPLOY_SSH_PRIVATE_KEY` / `DEPLOY_SSH_PUBLIC_KEY` |
| Deploy key on your server provider | 🤖 | Adds it to Hetzner or DigitalOcean as `<slug>-deploy` |
| Firewall | 🤖 | The provider's firewall `<slug>`: SSH, HTTP and HTTPS in, nothing else |
| Server (or Production and Staging servers) | 🤖 **gated** | Buys the size and place saved on the Servers step, at the price read from your account just then; first boot makes the `deploy` user (deploy key only, in the `docker` group), turns off root and password logins, installs Docker and unattended upgrades, and turns on ufw |
| Server names in DNS | 🤖 (gated to change a name that points elsewhere) | `server.<domain>` (and `staging-server.<domain>`) as A and AAAA records, not proxied |
| Server set up | 🤖 | Connects as `deploy` with the deploy key, waits for the first boot to finish and checks Docker. The server's host key is remembered in the keys file (`SERVER_HOST_KEY_<id>`); a different one later is refused |

Every change is a line in `<slug>.provision.log` next to the app's keys file (no secret values). The Assistant keeps the last check in `.chainsaw/provision.json` (git-ignored) to show the step's status without network.

Still to build, as more steps on the same list (Phase 7):
1. Read `chainsaw.config.ts` (app identity) and check which bootstrap keys are available.
2. Check the current state of every service through its API.
3. Show the plan: 🤖 steps it will run, 🤝/🧍 steps it needs from you, gated steps needing approval.
4. Apply in dependency order:
   Cloudflare zone → VPS → DNS → AWS SES (+ DNS records) → R2 → GitHub repo settings → PostHog → Apple → Google → Microsoft.
5. At each human step: print exact instructions and values, wait, check through the API, continue. The run can be stopped and resumed safely at any point.
6. Write non-secret outputs (IDs, URLs) to the repo; write secrets to the secrets manager and sync them to where they're used (the release controller, your machine's build steps).
7. Finish with a report: what was done, what's waiting on you or a third party (e.g. SES review), and which bootstrap keys to rotate now.
