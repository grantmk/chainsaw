# 0001. TypeScript monorepo (pnpm + Turborepo)

- **Status:** Proposed (exception: the marketing site is WordPress/PHP, per [0021](0021-wordpress-marketing-site.md))
- **Date:** 2026-11-30

## Context
The backend is fixed as Node.js + Express. The admin dashboard and the marketing site are web apps. chainsaw is one person's reusable template, built with heavy AI-agent assistance, and debugging matters most.

## Decision
Use TypeScript (strict) for every part: API, app client, desktop shell UI, admin, marketing site, scripts. All of it lives in one repo with **pnpm workspaces** and **Turborepo** for cached, dependency-aware task running.

## Alternatives considered
- **Polyrepo** (separate repos per app/backend): makes contract changes multi-repo dances, and a template is harder to keep coherent.
- **Nx**: more powerful, more config. Turborepo is enough at this scale.
- **npm/yarn workspaces**: pnpm is faster and stricter about undeclared dependencies. Expo supports pnpm monorepos. If a React Native native module misbehaves with isolated `node_modules`, fall back to `node-linker=hoisted` in `.npmrc`.

## Consequences
- One language and one type system: a Zod schema in `packages/shared` validates the request on the client, validates it again on the server, and types the response, with no codegen step.
- An agent (or you) can follow a bug from the UI to the database in one search.
- One `pnpm install`, one CI pipeline, one place to bump dependencies.
- The Expo/Metro + pnpm monorepo setup needs care up front (documented when scaffolded).
