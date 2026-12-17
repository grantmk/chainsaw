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
2. The client generates a `requestId` (UUID) and sends it as `x-request-id`, plus `x-app-version` and `x-app-channel`. The API reuses a well-formed ID or makes its own, echoes it back, and makes it available to the whole request (AsyncLocalStorage), so even records created inside libraries (e.g. sign-in emails) carry it.
3. Apps older than `MIN_APP_VERSION` get `426 upgrade_required` and show "please update".
4. The handler validates input with schemas from `packages/shared` (`parseBody`/`parseQuery`/`parseParams`); a failure returns `400` with field errors. Cookie-authenticated writes from untrusted browser origins get `403`.
5. Errors become `{ "error": { "code", "message", "requestId", "fields"? } }`. Unexpected ones (5xx) are logged and reported to PostHog with the `requestId`.
6. The request's log line carries `requestId`, and `userId` once signed in.
7. The client shows a short code built from the `requestId` (`ERR-3F9A1C2B`). Support searches the logs (and later the admin dashboard) for it.

See [DEBUGGING.md](DEBUGGING.md) for how this trace is used.

## Repo layout (target)

```
chainsaw/
├── apps/
│   ├── assistant/      # The Assistant: local web GUI from new app to shipped (server/, src/, shared/); never deployed
│   ├── app/            # Expo app → iOS, Android, Web (one codebase)
│   ├── desktop/        # Tauri 2 shell; bundles apps/app's web export → macOS, Windows (store + direct overlay configs)
│   ├── api/            # Express API (src/server.ts) + job worker (src/worker.ts): same code, two entrypoints
│   ├── admin/          # Admin dashboard: react-admin (ra-core) + Shadcn Admin Kit
│   └── site/           # WordPress marketing site: theme, plugin list, config (content lives in WordPress)
├── packages/
│   ├── shared/         # Zod schemas, types, constants: the contract between client and server
│   ├── api-client/     # Typed fetch client built on the shared schemas (used by app + admin)
│   ├── db/             # Drizzle schema (one database: users, app data, editable content): chainsaw's tables in src/schema + migrations/, the app's in src/app-schema + app-migrations/; seed, test-database helper
│   ├── emails/         # React Email templates
│   ├── telemetry/      # Wrapper around PostHog: server (posthog-node) and app (posthog-react-native), typed events
│   ├── ui/             # (later) shared design tokens / NativeWind preset
│   ├── agent-skills/   # chainsaw's own agent skills (kickoff, feature, trace); see docs/SKILLS.md
│   └── config/         # @chainsaw/config: chainsaw.config.ts schema, identity derivation + placeholder checks (browser-safe at @chainsaw/config/app), env schema (Zod); shared tsconfig/eslint live at the repo root
├── infra/
│   ├── docker-compose.yml        # Development on your machine: Postgres + Mailpit (+ optional cloudflared tunnel)
│   ├── kamal/                    # config/deploy.yml + deploy.staging.yml / deploy.production.yml, hooks (pre-deploy migrations), secrets from the app's keys file
│   └── vps/                      # Provisioning/hardening, backup + restore scripts
├── tools/
│   └── chainsaw/       # `chainsaw provision` (src/provision: ensure-steps with approvals, ADR 0047) `chainsaw ship` (local pipeline: test, build, upload candidate) and `chainsaw release` (release controller service on the server + CLI)
├── chainsaw.config.ts  # App identity: name, slug, bundle IDs, domains, colours
├── promotion.config.ts # Promotion policy: pause switch, rollout steps, health thresholds, approvals
├── docs/               # You are here (adr/ = chainsaw's decisions, agents/ = config read by agent skills, app/ = the app's own docs)
├── GLOSSARY.md         # chainsaw's vocabulary (Assistant, destination, channel…); an app's is docs/app/GLOSSARY.md
└── CLAUDE.md           # Rules for AI agents working in this repo
```

### One database

Each environment has **one Postgres database** holding users, app data and any admin-editable content, so an app moves as one database ([ADR 0023](adr/0023-one-database-no-content-system.md)). App content is mostly code; editable data is edited through admin pages via the API.

### Dependency rules

- `apps/*` may import from `packages/*`. Never import one app from another.
  - Exception: `apps/desktop` consumes the *build output* of `apps/app`, not its source.
- `packages/shared` depends on nothing internal. Everything else may depend on it.
- `apps/assistant` runs only on the development machine. Its server is the one place outside `tools/chainsaw` that writes repo files (`chainsaw.config.ts`, `.chainsaw/assistant.json`) and starts shells. Its request/response shapes live in `apps/assistant/shared/api.ts`, not `packages/shared`, because they're internal to it ([ADR 0027](adr/0027-assistant-local-setup-gui.md)). Everything the owner runs is a button there: `server/parts.ts` lists the parts and their buttons, `server/run.ts` runs the scripts behind them in the background ([ADR 0037](adr/0037-owner-runs-everything-from-the-assistant.md)). Something new the owner would run gets a button there, not a command in the docs.
- Only `apps/api` (and its scripts) imports `packages/db`. Clients reach data through the API, never through the database directly. This includes the admin dashboard.

## App identity: one config file

Every name and identifier that differs from app to app lives in `chainsaw.config.ts`:

```ts
// App identity: the one file to edit when starting a new app from chainsaw (docs/ARCHITECTURE.md).
// Everything else (Expo config, Tauri config, Kamal, emails, provisioning) reads from here.
import { defineConfig } from "@chainsaw/config";

export default defineConfig({
  name: "My App",
  description: "One line about what the app does.",
  // ios | android | macAppStore | macDirect | microsoftStore | windowsDirect | web
  // (the marketing site and admin dashboard are always included)
  destinations: ["ios", "android", "macAppStore", "macDirect", "microsoftStore", "windowsDirect", "web"],
  slug: "my-app",
  scheme: "myapp",
  bundleId: "com.example.myapp",
  androidPackage: "com.example.myapp",
  windowsIdentity: "Example.MyApp",
  domains: {
    site: "example.com",
    app: "app.example.com",
    api: "api.example.com",
    admin: "admin.example.com",
    downloads: "downloads.example.com",
    media: "media.example.com",
    updates: "updates.example.com",
  },
  emailFrom: "My App <hello@example.com>",
  posthogRegion: "eu", // "us" | "eu": asked when the app is set up
  brand: { primary: "#4F46E5", background: "#FFFFFF" },
  servers: { staging: "server.example.com", production: "server.example.com" },
});
```

The Assistant's Details step edits the identity fields in place (comments and the rest of the file are kept), and the schema enforces the store rules: name at most 30 characters when any store is a destination, description at most 80. `destinations` is recorded but not yet acted on: ⏳ tooling will skip what isn't a destination.

The API, the Expo `app.config.ts` (names, bundle IDs, scheme, colours), the app's theme, the admin's title, the desktop app's Tauri config (`apps/desktop/scripts/config.ts`) and the marketing site's settings (`apps/site/scripts/site-config.ts`: name, colours, links to every destination) read from it. `chainsaw ship` refuses to ship while it still holds the template's example values.

**Keep the `@chainsaw/*` package names** in apps built from chainsaw: they're internal, and keeping them makes merging later chainsaw improvements (`git merge upstream/main`) painless.

### Template-owned and app-owned paths

In an app, every path is template-owned, app-owned or shared ([ADR 0031](adr/0031-copied-template-with-ownership-split.md)); the lists are in `packages/config/src/template.ts`. The template owns every file it ships, so a template update replaces them. The app owns `chainsaw.config.ts`, `README.md`, `docs/SPEC.md`, `docs/app/`, its icons (`apps/app/assets/`, and the desktop set in `apps/desktop/src-tauri/icons/` that the Look step makes from them), the marketing site's theme (`apps/site/theme/`), its tables and migrations (`packages/db/src/app-schema/`, `packages/db/app-migrations/`) and each feature's own files. Both edit the manifests, the lock file and a few registration lists (`app-schema/index.ts`, `app.ts`, `shared` and `api-client` index files, `events.ts`, the app's `_layout.tsx` and home screen, the admin's `App.tsx`), each by adding one-line entries. `pnpm chainsaw doctor` lists the app's changes to template-owned files.

## Starting a new app from chainsaw

1. Clone chainsaw with its history (not a GitHub template copy, which can't merge later updates: [ADR 0030](adr/0030-each-app-its-own-github-repo.md)), `pnpm install`, then `pnpm assistant`. The **Assistant** walks the steps below in the browser and hands the thinking work (the idea, the spec, provisioning) to your coding agent in a terminal next to it. Without the Assistant, `/chainsaw-kickoff` in your coding agent covers the same ground. On Windows, all of this runs natively in PowerShell, with psmux keeping the terminals running ([ADR 0029](adr/0029-native-windows-powershell-psmux.md)).
2. Keep chainsaw as a git remote named `upstream`, so later improvements can be merged with `pnpm chainsaw update` (fetch, merge, `pnpm install`, `pnpm check`; [ADR 0031](adr/0031-copied-template-with-ownership-split.md)).
3. Fill in the Assistant's **Details** step (name, description, destinations, organisation, domain), which writes `chainsaw.config.ts`. The **Servers** step writes `hosting` and `servers`. Edit the file directly for the rest (PostHog region, brand colours) until those steps exist. ⏳ `npm create chainsaw@latest` will replace step 1.
4. Press **Set up** on the Assistant's Provision step (or have the agent run `pnpm chainsaw provision --apply`) with the bootstrap keys saved on the Keys step. It sets up every service built so far, asks before anything costs money, and tells you exactly what to do for the human-only steps ([PROVISIONING.md](PROVISIONING.md)).
5. `pnpm bootstrap` (creates `.env` with this folder's own block of local ports, starts Postgres + Mailpit, migrates, seeds), then `pnpm dev` (API, worker, Expo). Local development needs no cloud keys, and several projects can run side by side.
6. Build app-specific features (recipe below). Keep general improvements generic so they can go back upstream to chainsaw.

## Adding a feature (the recipe agents follow)

Example: "notes" that a signed-in user can create and list.

1. **Table:** add `packages/db/src/app-schema/notes.ts` (export it from `app-schema/index.ts`; import it in the API from `@chainsaw/db/app-schema`). Reference the owner with `userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" })`, so deleting an account deletes the user's data (app-store rule). Then `pnpm --filter @chainsaw/db db:generate --name notes` and commit the SQL migration in `packages/db/app-migrations/`. The app's tables are their own migration set, applied after chainsaw's, so template updates never collide with them ([ADR 0031](adr/0031-copied-template-with-ownership-split.md)); chainsaw's own tables live in `src/schema/` and use `db:generate:chainsaw`. Migrations must stay backwards-compatible for one release.
2. **Contract:** add `packages/shared/src/notes.ts` with the request/response schemas (`createNoteRequestSchema`, `noteSchema`, …) and export it from `index.ts` in one line.
3. **Route:** add `apps/api/src/routes/notes.ts` following `routes/me.ts`: `requireSession(auth)` (plus `requireRole("admin")` if needed), `parseBody(schema, req)`, Drizzle query scoped to `currentUser(res).id`, typed response. Mount it in `app.ts`.
4. **Test first:** `apps/api/src/notes.test.ts` with `startTestApp()` + `signIn(t, email)` from `src/test/harness.ts` (real Postgres). Cover: unauthenticated 401, validation 400, the happy path, and that another user can't see your notes.
5. **Client:** add methods to `packages/api-client` (validated with the shared schemas) and a test.
6. **Screen:** add `apps/app/src/app/notes.tsx` (Expo Router), use `useQuery`/`useMutation` with `api.*`, show errors with `userMessage()`, give interactive elements a `testID`, and add a Playwright test in `apps/app/e2e/`. Decide where it sits in `src/app/_layout.tsx`: open to everyone (the default), or behind sign-in only if it is useless without an account. An open screen that saves user data opens `/sign-in` at that action, not on arrival ([0032](adr/0032-app-open-before-sign-in.md)).
7. **Telemetry:** add event names to `packages/telemetry/src/events.ts` and capture through `telemetry`.
8. **Admin pages?** Add the feature's own admin router (`apps/api/src/routes/admin-notes.ts`, `requireSession` + `requireRole("admin")`, the same list shape as `routes/admin.ts`) mounted at `/v1/admin/notes` in `app.ts`, a page in `apps/admin/src/pages/`, and one `<Resource name="notes">` line in `apps/admin/src/App.tsx` (the data provider reads any `GET /v1/admin/<resource>` list). Data that must be editable gets an edit page the same way, instead of a CMS ([ADR 0023](adr/0023-one-database-no-content-system.md), [0033](adr/0033-admin-dashboard-built.md)).
9. **Docs:** if it introduces a new tool or pattern, add it to `docs/app/STACK.md` with an ADR in `docs/app/adr/` (in chainsaw itself: `docs/STACK.md` and `docs/adr/`).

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

Details: [PUBLISHING.md](PUBLISHING.md), [ADR 0010](adr/0010-desktop-direct-distribution.md).

## Environments

| Env (`APP_ENV`) | API | Database | OTA channel | Gets |
| --- | --- | --- | --- | --- |
| `development` | `localhost:3000` (or this folder's port block) on **your machine** (optional tunnel `dev-api.<domain>`) | Docker Postgres on your machine | none (dev client, live reload) | Your working copy; Mailpit catches all email |
| `staging` | `api.staging.<domain>` | Own Postgres (Kamal accessory on the public server) | `staging` | Candidates from `chainsaw ship`; TestFlight / Play internal |
| `production` | `api.<domain>` | Own Postgres; continuous + nightly backups to Cloudflare R2 | `production` | Each candidate, immediately after staging smoke tests pass |

**Development runs on your local machine**, which also runs every test suite and builds every artifact (`chainsaw ship`). **Staging and production run on public server(s)** (one by default, splittable later) as **Kamal** destinations behind kamal-proxy, plus Kamal accessories for the **release controller** (with its `ops` database), a private Docker registry and xprem ([ADR 0022](adr/0022-kamal-deploys.md), [ADR 0017](adr/0017-local-dev-and-builds-public-staging-prod.md)). Promotion staging → production is automatic and immediate, and runs on the server even when your machine is off: see **[ENVIRONMENTS.md](ENVIRONMENTS.md)**.

Each build embeds `APP_ENV`, `APP_VERSION`, `GIT_SHA` and `DISTRIBUTION_CHANNEL`. These go out with every analytics event and error. The API's `GET /health` returns `APP_ENV`, `APP_VERSION` and `GIT_SHA`, so you can always tell which code you're looking at.
