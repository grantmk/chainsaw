# Architecture

## System diagram

```mermaid
flowchart LR
  subgraph Clients
    IOS[iOS app<br/>Expo]
    AND[Android app<br/>Expo]
    WEB[Web app<br/>Expo web export]
    MAC[macOS app<br/>Tauri · store + direct]
    WIN[Windows app<br/>Tauri · store + direct]
    ADM[Admin dashboard<br/>react-admin]
    SITE[Marketing site<br/>WordPress]
  end

  subgraph VPS["Public server (Kamal): staging + production + release controller"]
    PROXY[kamal-proxy<br/>HTTPS · routing]
    STATIC[nginx images<br/>web app · admin]
    WP[WordPress + MariaDB<br/>marketing site]
    API[API<br/>Node + Express]
    JOBS[Job worker<br/>pg-boss]
    DB[(PostgreSQL)]
    BAK[Backups<br/>WAL-G · db-backup · rclone]
    CTL[Release controller<br/>+ ops DB]
    REG[(Private registry)]
    XP[xprem<br/>OTA updates]
  end

  subgraph SaaS
    SES[Amazon SES]
    SNS[AWS SNS<br/>bounces/complaints]
    PH[PostHog<br/>analytics · replay · flags · errors]
    BKT[(Cloudflare R2<br/>private · backups)]
    DL[(Cloudflare R2<br/>public · downloads.domain<br/>installers · update feeds)]
    MEDIA[(Cloudflare R2<br/>public · media.domain<br/>admin uploads)]
  end

  IOS & AND & WEB & MAC & WIN -->|REST + session| PROXY
  ADM -->|REST, admin role| PROXY
  PROXY --> API
  PROXY --> STATIC
  PROXY --> WP
  STATIC -.->|serves| WEB & ADM
  WP -.->|serves| SITE
  API --> DB
  BAK --> DB
  BAK --> BKT
  IOS & AND -.->|OTA updates| XP
  CTL -->|kamal deploy / rollback| PROXY
  API --> MEDIA
  MAC & WIN -.->|auto-update| DL
  SITE -.->|download links| DL
  JOBS --> DB
  JOBS --> SES
  SES --> SNS -->|webhook| API
  IOS & AND & WEB & MAC & WIN & ADM & SITE -.->|events, errors| PH
  API -.->|server events, errors| PH
```

### How a request moves

1. kamal-proxy terminates HTTPS (Cloudflare origin certificate) and forwards `api.<domain>` traffic to the API container.
2. The client generates a `requestId` (UUID) and sends it as the `x-request-id` header.
3. Express middleware attaches `requestId` and `userId` to the request logger. Every log line for that request carries both.
4. Zod validates input against the schema in `packages/shared`. A failure returns `400` with field errors.
5. If the handler throws, the error middleware logs it, reports it to PostHog with `requestId`, and returns `{ error, code, requestId }`.
6. The client shows a short error code built from `requestId`. Support pastes that code into the admin dashboard (or into the logs) and finds the exact request.

See [DEBUGGING.md](DEBUGGING.md) for how this trace is used.

## Repo layout (target)

```
chainsaw/
├── apps/
│   ├── app/            # Expo app → iOS, Android, Web (one codebase)
│   ├── desktop/        # Tauri 2 shell; bundles apps/app's web export → macOS, Windows (store + direct overlay configs)
│   ├── api/            # Express API (src/server.ts) + job worker (src/worker.ts): same code, two entrypoints
│   ├── admin/          # Admin dashboard: react-admin (ra-core) + Shadcn Admin Kit
│   └── site/           # WordPress marketing site: theme, plugin list, config (content lives in WordPress)
├── packages/
│   ├── shared/         # Zod schemas, types, constants: the contract between client and server
│   ├── api-client/     # Typed fetch client built on the shared schemas (used by app + admin)
│   ├── db/             # Drizzle schema (one database: users, app data, editable content), migrations, seed, test-database helper
│   ├── emails/         # React Email templates
│   ├── telemetry/      # Wrapper around PostHog (server part now; client part in Phase 3)
│   ├── ui/             # (later) shared design tokens / NativeWind preset
│   └── config/         # @chainsaw/config: chainsaw.config.ts schema + env schema (Zod); shared tsconfig/eslint live at the repo root
├── infra/
│   ├── docker-compose.yml        # Development on your machine: Postgres + Mailpit (+ optional cloudflared tunnel)
│   ├── kamal/                    # config/deploy.yml + deploy.staging.yml / deploy.production.yml, hooks (pre-deploy migrations), secrets via Infisical
│   └── vps/                      # Provisioning/hardening, backup + restore scripts
├── tools/
│   └── chainsaw/       # `chainsaw provision` (Pulumi + store/PostHog steps) `chainsaw ship` (local pipeline: test, build, upload candidate) and `chainsaw release` (release controller service on the server + CLI)
├── chainsaw.config.ts  # App identity: name, slug, bundle IDs, domains, colours
├── promotion.config.ts # Promotion policy: pause switch, rollout steps, health thresholds, approvals
├── docs/               # You are here
└── CLAUDE.md           # Rules for AI agents working in this repo
```

### One database

Each environment has **one Postgres database** holding users, app data and any admin-editable content, so an app moves as one database ([ADR 0023](decisions/0023-one-database-no-content-system.md)). App content is mostly code; editable data is edited through admin pages via the API.

### Dependency rules

- `apps/*` may import from `packages/*`. Never import one app from another.
  - Exception: `apps/desktop` consumes the *build output* of `apps/app`, not its source.
- `packages/shared` depends on nothing internal. Everything else may depend on it.
- Only `apps/api` (and its scripts) imports `packages/db`. Clients reach data through the API, never through the database directly. This includes the admin dashboard.

## App identity: one config file

Every name and identifier that differs from app to app lives in `chainsaw.config.ts`:

```ts
export default {
  name: "My App",
  slug: "my-app",
  scheme: "myapp",                       // deep links: myapp://
  bundleId: "com.example.myapp",         // iOS + macOS
  androidPackage: "com.example.myapp",
  windowsIdentity: "Example.MyApp",
  domains: { site: "example.com", app: "app.example.com", api: "api.example.com", admin: "admin.example.com" },
  emailFrom: "My App <hello@example.com>",
  posthogRegion: "eu",                   // "us" | "eu", asked when the app is set up
  brand: { primary: "#...", background: "#..." },
};
```

The Expo `app.config.ts`, `tauri.conf.json` (generated), the WordPress site config, the email templates and the API all read from it. Renaming an app means editing one file.

## Starting a new app from chainsaw

1. Create the new repo from chainsaw (GitHub template, or clone and re-point `origin`).
2. Keep chainsaw as a git remote named `upstream`, so later improvements can be merged with `git fetch upstream && git merge upstream/main`.
3. Edit `chainsaw.config.ts`, then run the init script (planned: `pnpm chainsaw:init`). It regenerates native config and checks the identifiers.
4. Have the agent run `pnpm chainsaw provision --env staging` (then `production`) with the bootstrap keys available from the secrets manager. It sets up every service and walks you through the human-only steps ([PROVISIONING.md](PROVISIONING.md)).
5. Run `pnpm dev` locally (local dev needs no cloud keys: Postgres and Mailpit run in Docker).
6. Build app-specific features. Keep general improvements generic so they can go back upstream to chainsaw.

## Distribution channels

Each build bakes in a `DISTRIBUTION_CHANNEL`. It's attached to every analytics event, error and API request (`x-app-channel`), and it decides channel-specific behaviour (updater on/off, where "please update" points, payment path).

| `DISTRIBUTION_CHANNEL` | Platform | Package | Updates |
| --- | --- | --- | --- |
| `ios-app-store` | iOS | Xcode + fastlane (Mac) | App Store + xprem OTA |
| `google-play` | Android | Gradle + fastlane (AAB) | Play + xprem OTA |
| `mac-app-store` | macOS | Tauri `.pkg`, sandboxed | Mac App Store |
| `mac-direct` | macOS | Tauri `.dmg`, Developer ID, notarized | Tauri updater |
| `windows-store` | Windows | Tauri NSIS `.exe`, offline WebView2 | Tauri updater |
| `windows-direct` | Windows | Tauri NSIS `.exe`, signed | Tauri updater |
| `web` | Browser | Expo web export | Every deploy |

Details: [PUBLISHING.md](PUBLISHING.md), [ADR 0010](decisions/0010-desktop-direct-distribution.md).

## Environments

| Env (`APP_ENV`) | API | Database | OTA channel | Gets |
| --- | --- | --- | --- | --- |
| `development` | `localhost:3000` on **your machine** (optional tunnel `api.dev.<domain>`) | Docker Postgres on your machine | none (dev client, live reload) | Your working copy; Mailpit catches all email |
| `staging` | `api.staging.<domain>` | Own Postgres (Kamal accessory on the public server) | `staging` | Candidates from `chainsaw ship`; TestFlight / Play internal |
| `production` | `api.<domain>` | Own Postgres; continuous + nightly backups to Cloudflare R2 | `production` | Each candidate, immediately after staging smoke tests pass |

**Development runs on your local machine**, which also runs every test suite and builds every artifact (`chainsaw ship`). **Staging and production run on public server(s)** (one by default, splittable later) as **Kamal** destinations behind kamal-proxy, plus Kamal accessories for the **release controller** (with its `ops` database), a private Docker registry and xprem ([ADR 0022](decisions/0022-kamal-deploys.md), [ADR 0017](decisions/0017-local-dev-and-builds-public-staging-prod.md)). Promotion staging → production is automatic and immediate, and runs on the server even when your machine is off: see **[ENVIRONMENTS.md](ENVIRONMENTS.md)**.

Each build embeds `APP_ENV`, `APP_VERSION`, `GIT_SHA` and `DISTRIBUTION_CHANNEL`. These go out with every analytics event and error. The API's `GET /health` returns `APP_ENV`, `APP_VERSION` and `GIT_SHA`, so you can always tell which code you're looking at.
