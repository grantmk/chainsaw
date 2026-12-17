# Debugging

Debuggability is the main reason chainsaw exists. Everything here gets built into the template from day one, so it isn't bolted on later during a production incident.

## Principles

1. **Every event can be traced across systems.** A user, a request, a build and a session each have an ID, and those IDs appear everywhere: logs, PostHog, error reports, the admin dashboard.
2. **Know exactly which code is running.** Every client and server reports `APP_ENV`, `APP_VERSION`, `GIT_SHA`, `platform` and `DISTRIBUTION_CHANNEL`. The same version can behave differently in a sandboxed store build and a direct build.
3. **Reproduce before fixing.** A bug becomes a failing test first, then gets fixed.
4. **Local mirrors production.** Real Postgres, real email flow (caught by Mailpit), same migrations, realistic seed data.
5. **Fail loudly at startup, not quietly at runtime.** Env config is validated by Zod when the process boots.

## Built-in debugging tools

Each item is marked **✅ built** or **⏳ planned (phase)**, so you and agents know what you can rely on today.

### IDs that tie everything together

| ID | Created by | Appears in |
| --- | --- | --- |
| `userId` | API at sign-up | ✅ API request log lines (signed-in routes), PostHog `identify`, error reports. ⏳ admin (Phase 5) |
| `requestId` | Client per request (`x-request-id`, our API client and Better Auth calls); the API generates one if missing or malformed | ✅ API logs, error responses, `email_log`, `audit_log`, server error reports, the debug menu |
| `sessionId` | PostHog SDK | ⏳ session replay is not switched on yet |
| `GIT_SHA` / `APP_VERSION` | Build time (`chainsaw ship` sets them; `dev` / `0.0.0-dev` locally) | ✅ `/health`, server logs, client telemetry |
| `DISTRIBUTION_CHANNEL` | Build time (`web` on the web build) | ✅ client telemetry, `x-app-channel` header. ⏳ server error reports |

Rule: `telemetry.identify(userId)` after sign-in and `telemetry.reset()` on sign-out (the app does both). Without this, nothing connects.

### Server

- ✅ **Structured logs (pino):** JSON in deployed environments, pretty-printed locally. One line per completed request with method, path (no query string), status, duration, `requestId`, and `userId` once signed in. `/health` isn't logged. Cookies, auth headers, redirect targets and SQL parameters are never logged.
- ✅ **Error handler:** one place turns thrown errors into `{ "error": { "code", "message", "requestId", "fields"? } }`. Unexpected errors (5xx) are logged and reported to PostHog; client errors (4xx) aren't.
- ✅ **`GET /health`:** `{ status, appEnv, version, gitSha, checks: { database } }`; 503 when the database is down.
- ✅ **Seed data:** `pnpm db:seed` creates an admin, a normal user, an unverified user and a banned user. `pnpm db:reset` starts over (development on localhost only).
- ✅ **Audit log:** every admin action (ban, impersonate, set role…) is written to `audit_log` with the actor and `requestId`.
- ✅ **Email log:** every email and its outcome (`queued`, `sent`, `failed`, `blocked`, `bounced`, `complained`) is in `email_log` with its `requestId`; read Mailpit (http://localhost:8025, or the `MAILPIT_UI_PORT` in `.env`) locally.
- ⏳ **VS Code `launch.json`** for attaching the debugger to the API and Vitest.
- ⏳ **Production data reproduction** with the restore-drill script ([0025](adr/0025-backups-with-existing-tools.md)) (Phase 6).
- ⏳ **Staging/production logs:** `kamal app logs -d production --grep <requestId>` (Phase 6).

### Clients (app, desktop, admin)

- ✅ **User-facing error codes:** errors show a short code like `ERR-3F9A1C2B` (from the `requestId`). Users quote it; you search logs for it.
- ✅ **Hidden debug menu** (tap the version in Settings 7 times; outside production for everyone, in production admins only, enforced by the route guard): env, version, sha, channel, API URL, `userId`, recent requests with their `requestId`s, **Copy diagnostics**, **Send test error** (checks the error pipeline).
- ⏳ Debug menu extras: environment switcher, feature-flag overrides, native test crash.
- ⏳ **PostHog session replay** (inputs masked) and a global handler for uncaught errors (today only explicit `captureException` calls are reported).
- ⏳ **Readable stack traces:** `chainsaw ship` uploading source maps and native symbols (Phase 6).
- ✅ **Dev tools:** React Native DevTools (Expo), browser devtools for web. ⏳ Tauri web inspector (Phase 4).

### The Assistant's terminals

- ✅ Every tab is a tmux session on the Assistant's own server: `tmux -L chainsaw ls` lists them, and **Copy attach command** joins one from your own terminal (same folder). They keep running after the browser or the Assistant closes; **End session** stops one.

### Admin dashboard ⏳ (Phase 5)

- Look up a user by email or ID → profile, sessions, recent errors, PostHog person and replays.
- Look up an error code / `requestId`.
- Impersonate a user (the API side exists and is audited), ban/unban, revoke sessions.

### Feature flags and kill switches ⏳

Gate risky features behind PostHog feature flags. A flag can turn off a broken feature in seconds, which beats waiting for app store review.

## Playbook: from bug report to fix

1. **Get an ID.** Error code, `requestId`, user email, or the "Copy diagnostics" output.
2. **Find the trace.** Admin → user → recent errors / PostHog person → replay of the session. Logs filtered by `requestId`.
3. **Identify the build and environment.** Check `APP_ENV` / `APP_VERSION` / `GIT_SHA` / `DISTRIBUTION_CHANNEL` on the event. Each environment has its own PostHog project.
   - Is the bug already fixed in a newer build?
   - Is it only in one channel (sandbox, signing, updater)?
   - Did it show up in development or staging first? The candidate's history is in the pipeline run.
4. **Stop the damage if needed.** Turn off the feature flag, run the **rollback** workflow, or pause promotion. Fixes go through `chainsaw ship` like everything else; they reach production minutes after staging smoke tests pass.
5. **Reproduce locally.** Seed or copy the relevant state. Write a **failing test** (Vitest/Supertest for API logic, Playwright for web flows, Maestro for mobile flows).
6. **Fix, then watch the test pass.**
7. **Ship and verify.** Watch PostHog for the error going quiet on the new version.
8. **Record what you learned.** If this kind of bug could happen again, add a guard (validation, test, lint rule) and a line under "Known gotchas" below.

## Testing pyramid

| Layer | Tool | Runs |
| --- | --- | --- |
| Unit | Vitest | `pnpm check` and every `chainsaw ship` |
| API integration | Vitest + Supertest + real Postgres (Testcontainers; needs Docker) | `pnpm check` and every `chainsaw ship` |
| Web / admin E2E | Playwright (`apps/app/e2e`) | ✅ manual: `pnpm --filter @chainsaw/app test:e2e` with the stack running. ⏳ in `chainsaw ship` (Phase 6b) |
| Mobile E2E | Maestro (`apps/app/.maestro`) | ⏳ written, not yet run; in `chainsaw ship` in Phase 6b |

## Known gotchas

_Add entries here as they're found: symptom → cause → fix._

- **The development copy loads its manifest through a tunnel, then can't fetch the bundle** → Metro builds the bundle address from the request host plus its own port (`https://dev.<domain>:8081/…`) → start Metro with `EXPO_PACKAGER_PROXY_URL=https://dev.<domain>` (the Run step's tunnel does, through Turborepo's `passThroughEnv` for `dev`).
- **`https://api.dev.<domain>` has no valid certificate** → Cloudflare's free Universal SSL covers one level of subdomain only → use `dev-api.<domain>` ([0044](adr/0044-development-copy-on-a-phone.md)).
- **Windows: the Android build fails in `react-native-worklets` with `ninja: error: manifest 'build.ninja' still dirty after 100 tries`** → the Android plugin's default CMake 3.22.1 ships Ninja 1.10, which can't handle the long paths in pnpm's store → build with CMake 3.31.6 (Ninja 1.12.1): **Install on your Android phone** sets `ORG_GRADLE_PROJECT_android.cmakeVersion=3.31.6`, which Expo reads as `android.cmakeVersion`.
- **`[CXX1300] CMake '3.31.6' was not found in SDK, PATH, or by cmake.dir property`** → Gradle fetches the NDK and its default CMake by itself, but no other CMake, and Android Studio's setup doesn't install the command-line tools that hold `sdkmanager` → on Windows the Install button fetches Google's command-line tools (pinned in `apps/assistant/server/phone.ts`) and runs `sdkmanager --install "cmake;3.31.6"` once.
- **Windows PowerShell's `Expand-Archive` fails with `MethodCountCouldNotFindBest`, or `Invoke-WebRequest` crawls** → started from PowerShell 7, Windows PowerShell inherits its module path and loads the wrong Archive module; the download is slowed by its progress bar → use Windows' own `curl.exe` and `tar.exe` in scripts the Assistant runs.
- **A `.bat` script gets only part of an argument such as `cmake;3.31.6`** → cmd.exe splits a batch file's arguments at `;`, `,` and `=` → the Run step quotes those on Windows (`quote` in `apps/assistant/server/run.ts`).
- **An emulator or phone stays "unauthorized" and keeps asking Allow USB debugging?** → an adb server started earlier by another program uses its own key, not `~/.android/adbkey` → tap Allow, or restart the adb server from the Android SDK (`adb kill-server`, then any adb command), and the emulator trusts this computer's key by itself.
- **Cloudflare quick tunnels (`trycloudflare.com`) answer 429, or their new hostname doesn't resolve** → account-less tunnels are rate-limited, and the local resolver caches the "not found" from asking too early → use the app's own named tunnel (Run step, **Tunnel to this computer**).

- **A container's port is reachable from the internet although ufw denies it** → Docker writes its own iptables rules ahead of ufw's → the provider's firewall (made by Provision, SSH/HTTP/HTTPS only) is the one that keeps other ports closed; don't remove it ([0047](adr/0047-provision-step-ensure-steps.md)).
- **`SyntaxError: The requested module 'ssh2' does not provide an export named …` under tsx or Node, though Vitest passes** → ssh2 is CommonJS, and Node only gives an ES module its default export (Vitest's interop hides this) → `import ssh2 from "ssh2"; const { Client } = ssh2;`.

- **Email templates crash with `React is not defined` when run outside `packages/emails`** → tsx applies the JSX setting only from the tsconfig of the directory it starts in → every `.tsx` template starts with `/** @jsxRuntime automatic */ /** @jsxImportSource react */` (guarded by `packages/emails/src/runtime.test.ts`).
- **New auth plugin, but no table/column for it** → Better Auth's tables are generated → `pnpm --filter @chainsaw/api auth:schema`, then `pnpm --filter @chainsaw/db db:generate:chainsaw` (auth tables are chainsaw's set) and commit the migration.
- **Search Console says the service account can't read the site (403, or no property found)** → the property's address doesn't match (`sc-domain:example.com` is the Domain property; `https://example.com/` and `https://www.example.com/` are separate URL-prefix properties), or the service account's email isn't a user of that property → add the email under the property's *Settings → Users and permissions*; `chooseProperty` (`tools/chainsaw/src/search-console/property.ts`) tries the Domain property, then each URL form.
- **The report puts your brand's searches among the ideas** → Google's `brandedClassification` returns zero rows (not an error) for sites too small or new to classify → the report falls back to the app's name from `chainsaw.config.ts` and says so in its notes; a brand spelled differently from the name isn't caught until Google classifies the site.
- **"Key creation is not allowed on this service account"** in Google Cloud → organizations created on or after 2024-05-03 enforce `iam.disableServiceAccountKeyCreation` by default → use the Search terms step's **Use a Search Console export**, or exempt the project from the policy.- **Tests fail with "Could not find a working container runtime strategy"** → integration tests start Postgres with Testcontainers → start Docker.
- **`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` (e.g. "parameter property is not supported in strip-only mode") when Expo loads `app.config.ts`** → Expo, like Node 22.6+, strips TypeScript types instead of compiling, so syntax that generates code (parameter properties, enums, namespaces) fails → `erasableSyntaxOnly` is on in every tsconfig so `tsc` catches it first; write fields out explicitly.
- **Sign-in codes rate-limited for everyone at once / not at all** → Better Auth only enables rate limiting when `NODE_ENV=production`, and needs a header with the real client IP → we set `AUTH_RATE_LIMIT` (on outside development) and `CLIENT_IP_HEADER` (`cf-connecting-ip` behind Cloudflare) explicitly.
- **"Delete account" fails with SESSION_EXPIRED** → Better Auth refuses deletion with sessions older than a day → the app confirms deletion with a fresh emailed code first.
- **`pnpm setup` edits your shell profile instead of setting up the repo** → `setup` is a built-in pnpm command → ours is `pnpm bootstrap`. Don't name root scripts after pnpm commands (`setup`, `init`, `install`, `link`, …).
- **Two React versions / "Incompatible React versions" in email rendering** → pnpm auto-installs the latest React for packages that list it as a peer (e.g. server-side auth plugins) → React is pinned in the pnpm `catalog`, declared at the root and forced with `overrides` in `pnpm-workspace.yaml`; bump it only together with the Expo SDK.
- **Turborepo replays a stale "pass"** → task hashes must include dependencies and root configs → `transit` dependsOn and `globalDependencies` in `turbo.json`; keep new root config files in that list.
- **`skills sync` says "No matching skills found" for a skill whose folder exists** → the CLI matches the `name` in the SKILL.md frontmatter, not the folder (Vercel's are `vercel-react-native-skills`, …) → reference the frontmatter name.
- **Agent skills missing in Claude Code after `skills sync`** → with several agents in one `-a` list the CLI skipped `.claude/skills` links (skills 1.10.0) → our scripts pass `-a claude-code` only; other agents read the shared `.agents/skills/` anyway.
- **A tool fails at runtime after `pnpm install` (e.g. tsx/esbuild "binary not found")** → pnpm blocks dependency install scripts by default → add the package to `onlyBuiltDependencies` in `pnpm-workspace.yaml` (only after checking what its script does).
- **typescript-eslint errors after a TypeScript upgrade** → typescript-eslint supports TypeScript `<6.1` (as of Dec 2026); TypeScript 7 is the new native compiler → keep `typescript` pinned to `~6.0` until typescript-eslint supports 7.
- **`docker compose pull` fails with `429 Too Many Requests`** → anonymous Docker Hub rate limit (common on shared IPs) → `docker login`, or pull via a mirror (e.g. `mirror.gcr.io/library/postgres:18-alpine`) and retag.
- **A value typed in `res.locals` is `any` everywhere you read it** → Express types `res.locals` as `Record<string, any>` intersected with your declarations, so a declared property still reads as `any` → keep per-request values in a typed store (`apps/api/src/session-user.ts` uses a `WeakMap` keyed by the response); the type-aware lint rules (`no-unsafe-*`) flag any new leak.
- **`pnpm install` fails building `node-pty`** → it's a native module (the Assistant's terminals) and compiles on install → install a C++ toolchain and Python: Xcode Command Line Tools on macOS (`xcode-select --install`), `build-essential python3` on Debian/Ubuntu. Windows uses node-pty's prebuilt binaries (x64, arm64); if it still compiles, install the Visual Studio Build Tools "Desktop development with C++" workload.
- **The Assistant says "Open the Assistant with the link printed in your terminal"** → each launch makes a new token, exchanged for a cookie by the printed link → open the link from the latest `pnpm assistant` output (an old tab or bookmark won't work).
- **Parsing `tmux` output splits wrong / labels look like `bash_Idea`** → tmux prints control characters (tabs included) as `_` in formats → separate fields with a printable character and put free text last (`apps/assistant/server/terminals/tmux.ts`).
- **Postgres 18 container loses data / won't start with an old volume** → the 18+ image stores data under `/var/lib/postgresql/<major>/docker` → mount the volume at `/var/lib/postgresql` (as `infra/docker-compose.yml` does), not `/var/lib/postgresql/data`.
- **A second project's API, Expo or Postgres fails with "address in use", or shows the other project's data** → both folders use the same local ports (e.g. a `.env` copied from another checkout) → `pnpm chainsaw doctor` warns about a clash; delete `.env` and run `pnpm bootstrap` to pick a free block. Ports live in `.env` and are recorded per folder in `~/.chainsaw/ports.json` (`CHAINSAW_HOME` overrides the folder); the Compose project name includes a hash of the folder path, so each folder has its own database. Start Expo with `pnpm dev` (it passes `RCT_METRO_PORT` and `API_URL` from `.env`), not `npx expo start`.
- **The Assistant shows no terminals, or an empty one, when started from inside tmux or psmux** → both refuse to attach a client inside one of their own sessions (`TMUX`, `PSMUX_ACTIVE`/`PSMUX_SESSION` are set there) → every multiplexer call drops those variables (`multiplexerEnv` in `apps/assistant/server/terminals/multiplexer.ts`); keep it that way for any new call.
- **On Windows, a terminal fails to start with "File not found" though `psmux` (or `pwsh`) runs in PowerShell** → node-pty doesn't search `PATH` with `PATHEXT` like a shell → resolve programs to full paths with `which` before spawning them.
- **psmux terminals open Git Bash instead of PowerShell** → psmux starts `$SHELL` when it's set → the Assistant drops `SHELL` for psmux on Windows; a `set -g default-shell` line in `apps/assistant/psmux.conf` would also override it.
- **`spawnSync pnpm ENOENT` (or `npx`, `tsx`…) on Windows from `execFileSync`/`spawn`** → those are `.cmd` shims, which Node only starts through a shell → run Node itself (`process.execPath`, e.g. `--import tsx script.ts`) or use `execa`, which resolves shims.
- **`ERR_UNSUPPORTED_ESM_URL_SCHEME … Received protocol 'c:'` on Windows** → `import()` of an absolute Windows path → import `pathToFileURL(path).href` (or `new URL(…, import.meta.url).href`), never the bare path.
- **`git worktree remove` fails on Windows with "Filename too long", leaving the folder behind** → Git for Windows stops at 260 characters unless `core.longpaths` is set, and pnpm's `node_modules` goes deeper → delete the folder with Node's `fs.rm`, then `git worktree prune` (`removeWorktree` in `tools/chainsaw/src/git.ts`).
- **`Error: AttachConsole failed` from `conpty_console_list_agent` in the Assistant's log on Windows** → when a terminal closes, node-pty forks a helper to list the console's processes, which crashes if the console is already gone; node-pty carries on without it → harmless noise, terminals still close; ignore it unless terminals stop closing.
- **A browser test types into a terminal and nothing appears (Windows)** → keys sent before the shell has drawn its prompt are lost, and PowerShell starts slowly → wait for the prompt (`toHaveText(/\S/)`) before typing; PowerShell needs `$(40+2)`, not `$((40+2))`.
- **On Windows a folder "also uses" its own ports, or a lookup by folder misses** → git spells folders `C:/Users/…`, Node `C:\Users\…` → compare and key folders through `path.resolve` (`folderKey` in `tools/chainsaw/src/ports.ts`), never as raw strings.
- **`listen EACCES: permission denied 127.0.0.1:<port>` on Windows, for a port nothing is using** → Windows reserves some ports (5357, and Hyper-V/WSL's excluded ranges: `netsh interface ipv4 show excludedportrange protocol=tcp`) → pick ports by trying them and moving on after `EACCES`/`EADDRINUSE` (`startHarness` in `apps/assistant/server/test-helpers.ts`, `portFree` in `tools/chainsaw/src/ports.ts`), never a fixed or random port taken on trust.
- **Two copies set up at the same moment get the same ports** → each read the port registry before the other recorded its block → `claimPorts` (`tools/chainsaw/src/ports.ts`) picks and records a block while holding a lock on `~/.chainsaw/ports.json`; never read, pick and write the registry in separate steps.
- **Sign-in returns 500 while `/health` says the database is ok** → `pnpm bootstrap` stopped before migrating (e.g. a port clash in `services:up`), so the database has no tables → fix the cause and run `pnpm bootstrap` again; it keeps `.env` and finishes the remaining steps.
- **Tests that start real processes (git, tmux/psmux, a pty) time out only in the full `pnpm check` on Windows** → process start-up is slow there and turbo runs every package at once → give such suites a longer `testTimeout`, and wait for the screen/state you need instead of acting right after starting a process (a key written to a pty before psmux has attached can be lost).
- **A package script fails on Windows with `'X' is not recognized as an internal or external command`** → `VAR=value cmd` is POSIX shell syntax, and pnpm runs scripts with cmd.exe on Windows → `cross-env VAR=value cmd`, or a Node script.
- **Two checkouts of the same app share one local database, and removing one's Docker volumes deletes the other's** → Compose project names used to come from the app slug (plus the port block), so two folders on the same ports (one with a `.env` older than the port registry) got the same project → new `.env` files name the project after the folder (`<slug>-dev-<hash>`), `chainsaw doctor` and `platform-check` register an existing `.env`'s ports, and `platform-check` never runs `down -v` on your checkout's project. An older `.env` keeps its name; delete it and re-run `pnpm bootstrap` (that starts a fresh database) if two folders still share one.
- **Admin dashboard: kit components render wrongly (a breadcrumb with no separators, links that don't navigate) or import an npm package called `cn`** → the shadcn CLI installed Shadcn Admin Kit with its paths flattened and imports rewritten, and Radix-style `ui` components where the kit expects Base UI ones → write the kit's files from its registry verbatim at their own paths (`src/components/admin/…`), keep `"style": "base-vega"` in `apps/admin/components.json`, and check that nothing imports `cn` from npm (ADR 0033).
- **The admin dashboard says "Failed to fetch" or sign-in is refused with 403 locally** → its origin isn't in the API's `WEB_ORIGINS` (a `.env` from before the admin existed) → add `http://localhost:<ADMIN_PORT>` to `WEB_ORIGINS` and `ADMIN_PORT` to `.env`, or delete `.env` and run `pnpm bootstrap`.
- **The desktop build fails on Windows with `LINK : fatal error LNK1104: cannot open file 'msvcrt.lib'`** → Rust uses the newest Visual Studio it finds, and that one has no C++ build tools (e.g. Visual Studio Community installed without "Desktop development with C++") → `apps/desktop/scripts/tauri.ts` now asks vswhere for an install with the C++ tools and builds in its environment; if there's none, install Visual Studio Build Tools with "Desktop development with C++".
- **The desktop app opens but sign-in "succeeds" and you're still signed out, or `/v1/me` says 401** → the window is on `tauri://localhost` / `http://tauri.localhost`, so the API's cookie isn't sent; the app must use the bearer token (`apps/app/src/lib/desktop.ts`) and the API must expose `set-auth-token` in CORS and list the origin in `DESKTOP_ORIGINS` (ADR 0034).
- **`pnpm --filter <pkg> up` updated dependencies instead of running the package's `up` script** → `up`, `install`, `update`, `add`, `remove`… are pnpm's own commands and win over scripts of the same name → name scripts so they can't clash (`local:up`), as CLAUDE.md says for root scripts.
- **The Keys step says the key is kept "in a file only you can read"** → no OS keychain answered (headless Linux without Secret Service, or a locked keyring) → `pnpm chainsaw keys keychain-test` shows it. On Linux the entry requires Secret Service on purpose: without it, `@napi-rs/keyring` quietly uses the kernel keyring, which forgets the key at reboot. Unlock or install a keyring (GNOME Keyring, KWallet), or accept the owner-only `~/.chainsaw/age-key.txt`.
- **A Microsoft Partner Center key shows as working though the account has no apps** → Partner Center answers 404 to "list my apps" when there are none; the check counts 404 as a working key on purpose. A 401 or 403 there means the Entra application isn't added in Partner Center with the Manager role.
- **Hetzner's `/v1/datacenters` answers 410 Gone, or server types have no `deprecated`** → Hetzner moved availability onto each server type's `locations[]` (`available`, `deprecation`) and removed the datacenters endpoint on 2026-10-01 → read availability from `server_types[].locations` (`hetznerCatalog` in `tools/chainsaw/src/servers/catalog.ts`); the published shapes are in `https://docs.hetzner.cloud/cloud.spec.json`.
- **A test's stand-in answers a request with the wrong shape** → `fakeFetch` uses the first route that matches, and the key checks' simple stand-ins (`fakeKeyServices`) also answer Hetzner's `/v1/locations` → list the fuller fakes (`fakeHetzner`, `fakeDigitalOcean`) before `fakeKeyServices`.
- **An Assistant browser test passes alone but fails in the full run, or the other way round** → every spec talks to the same e2e Assistant and its saved state (the domain, this computer's key, the keys) → specs run one at a time in file order (`workers: 1`), and a spec should pass whatever the earlier ones saved (the Search terms stand-in lists both `example.com` and `acme.app`).
- **DigitalOcean's price list fails with "sent something unexpected" on a real account** → a list that fits on one page comes back with `links: {}` (`pages` and `next` are optional in its spec) → parse `links.pages.next` as optional all the way down (`doLinks` in `tools/chainsaw/src/servers/catalog.ts`); the fake returns `links: {}` on the last page to keep it honest.
- **On a phone, React warns "There was an error during concurrent rendering but React was able to recover" at `RootLayout`** → a library loads an optional module with `import("…")` that isn't installed; Metro throws at once instead of rejecting, so the library's `.catch` never runs (`@better-auth/expo` loads `expo-network`; the web build is quiet) → the warning hides the real error in `error.cause`; install the module with `npx expo install` and rebuild the app (Install on your Android phone). `src/lib/optional-modules.test.ts` checks better-auth's.
