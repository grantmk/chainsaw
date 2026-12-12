# chainsaw

A reusable starter repo for building an app, debugging it, and shipping it through the **App Store (iOS), Google Play, Mac App Store, Microsoft Store, and signed macOS + Windows downloads from our own website**. It also includes the backend, an admin dashboard, and a marketing website.

Each new app starts as a copy of chainsaw. The repo handles the parts every app repeats (auth, email, analytics, crash reporting, admin, tests and builds, store submission), so the work goes into what makes the app different.

**Starting a new app:** copy the repo, `pnpm install`, then `pnpm assistant`. That's the last command you type: the **Assistant** opens in your browser and walks you from app name and destinations to a shipped app. Its buttons start, stop and open everything (app, admin, marketing site, desktop app, checks, updates) while chainsaw does the work in the background ([ADR 0037](docs/adr/0037-owner-runs-everything-from-the-assistant.md)). It hands the thinking work to your coding agent in a terminal beside it (tmux keeps those terminals running; on Windows, psmux in PowerShell). Prefer your agent alone? Run `/chainsaw-kickoff` in it instead. Windows works natively in PowerShell; no WSL needed.

**The core idea:** you give an AI agent high-privilege API keys for every service, and it **sets up everything an API allows**: Cloudflare, the server, SES, GitHub, PostHog, Infisical, App Store Connect, Google Play, Microsoft Partner Center. Where no API exists (accounts, legal and payment details, a few store forms), it prepares everything, tells you exactly what to do, checks the result, and carries on. See [docs/PROVISIONING.md](docs/PROVISIONING.md).

> **Status:** Phases 1–3 done: monorepo, `chainsaw ship` checks, backend core (API, auth, email, jobs, database) and the Expo app (verified on web; iOS/Android not yet run). The Assistant has its Details and Idea steps and terminals; the other seven steps are next. See [docs/ROADMAP.md](docs/ROADMAP.md).

## Quick start

```sh
nvm use                 # Node from .nvmrc (minimum 22.13)
corepack enable         # pnpm version from package.json
pnpm install
pnpm assistant          # everything else is a button in the Assistant ("Run on this computer")
```

What the buttons run, for agents and CI (people use the buttons):

```sh
pnpm bootstrap          # .env (fresh secret), Postgres + Mailpit in Docker, migrate, seed
pnpm dev                # API, worker, Expo (press w for web); prints this project's URLs
                        # Sign in as admin@example.com; the code arrives in Mailpit (URL printed by bootstrap)
pnpm check              # lint, typecheck, test (Turborepo; tests need Docker running)
pnpm chainsaw ship      # from a clean, pushed main: re-runs every check in a clean worktree

pnpm db:reset && pnpm db:seed   # start the local database over
```

Several projects can run at once on one machine: `pnpm bootstrap` gives each folder its own block of local ports (the first project gets the defaults, API 3000 and Expo 8081; the next 3001 and 8082, and so on), written to its `.env` and recorded in `~/.chainsaw/ports.json`.

## The stack in one breath

TypeScript everywhere, in one pnpm + Turborepo monorepo.
**Expo (React Native)**, open-source parts only (no Expo paid services), builds iOS, Android and web. **Tauri** wraps the web build for macOS and Windows, both for the stores and as signed direct downloads with auto-update.
**Node.js + Express + PostgreSQL (Drizzle)** run the backend, with **Better Auth** for sign-in and **Amazon SES** for email.
**PostHog** covers product analytics, session replay, feature flags and error/crash tracking.
The admin dashboard is **react-admin + Shadcn Admin Kit**. The marketing site is **WordPress**.
**Development runs on your local machine**, which also runs all tests and builds. **Staging and production run on a public server**, deployed with Kamal, with automatic promotion from staging to production.

Full detail: **[docs/STACK.md](docs/STACK.md)**

## Documentation map

| Doc | What it answers |
| --- | --- |
| [docs/STACK.md](docs/STACK.md) | What each layer uses, and the status of each choice. **Start here.** |
| [GLOSSARY.md](GLOSSARY.md) | The words chainsaw uses (Assistant, destination vs channel, check, hand-off…) |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the pieces connect, the repo layout, environments, and how to start a new app from chainsaw |
| [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md) | Development, staging, production, and how changes promote automatically between them |
| [docs/PLATFORMS.md](docs/PLATFORMS.md) | What works on macOS, Windows and Linux, and `pnpm chainsaw platform-check`, which checks it on your machine |
| [docs/PROVISIONING.md](docs/PROVISIONING.md) | What the agent automates per service, which keys it needs, what stays human, and the security guardrails |
| [docs/SKILLS.md](docs/SKILLS.md) | The agent skills every app gets, and which to use when |
| [docs/DEBUGGING.md](docs/DEBUGGING.md) | The debugging tools built in from day one, and the playbook for a bug report |
| [docs/PUBLISHING.md](docs/PUBLISHING.md) | Accounts, signing and store requirements per target, with a release checklist |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Build order and open decisions |
| [docs/adr/](docs/adr/) | Architecture Decision Records (ADRs): why each choice was made and what was rejected |
