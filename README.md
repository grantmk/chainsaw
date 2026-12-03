# chainsaw

A reusable starter repo for building an app, debugging it, and shipping it through the **App Store (iOS), Google Play, Mac App Store, Microsoft Store, and signed macOS + Windows downloads from our own website**. It also includes the backend, an admin dashboard, and a marketing website.

Each new app starts as a copy of chainsaw. The repo handles the parts every app repeats (auth, email, analytics, crash reporting, admin, tests and builds, store submission), so the work goes into what makes the app different.

**The core idea:** you give an AI agent high-privilege API keys for every service, and it **sets up everything an API allows**: Cloudflare, the server, SES, GitHub, PostHog, Infisical, App Store Connect, Google Play, Microsoft Partner Center. Where no API exists (accounts, legal and payment details, a few store forms), it prepares everything, tells you exactly what to do, checks the result, and carries on. See [docs/PROVISIONING.md](docs/PROVISIONING.md).

> **Status:** Phases 1–3 done: monorepo, `chainsaw ship` checks, backend core (API, auth, email, jobs, database) and the Expo app (verified on web; iOS/Android not yet run). See [docs/ROADMAP.md](docs/ROADMAP.md).

## Quick start

```sh
nvm use                 # Node from .nvmrc
corepack enable         # pnpm version from package.json
pnpm install
cp .env.example .env
pnpm services:up        # Postgres + Mailpit in Docker (Mailpit UI: http://localhost:8025)
pnpm --filter @chainsaw/db db:migrate && pnpm --filter @chainsaw/db db:seed   # with .env loaded
pnpm --filter @chainsaw/api dev          # API on http://localhost:3000 (try /health)
pnpm --filter @chainsaw/api dev:worker   # background jobs (sends email to Mailpit)
pnpm check              # lint, typecheck, test (Turborepo; tests need Docker running)
pnpm chainsaw ship      # from a clean, pushed main: re-runs every check in a clean worktree
```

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
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the pieces connect, the repo layout, environments, and how to start a new app from chainsaw |
| [docs/ENVIRONMENTS.md](docs/ENVIRONMENTS.md) | Development, staging, production, and how changes promote automatically between them |
| [docs/PROVISIONING.md](docs/PROVISIONING.md) | What the agent automates per service, which keys it needs, what stays human, and the security guardrails |
| [docs/DEBUGGING.md](docs/DEBUGGING.md) | The debugging tools built in from day one, and the playbook for a bug report |
| [docs/PUBLISHING.md](docs/PUBLISHING.md) | Accounts, signing and store requirements per target, with a release checklist |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Build order and open decisions |
| [docs/decisions/](docs/decisions/) | Architecture Decision Records (ADRs): why each choice was made and what was rejected |
