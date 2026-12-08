# 0031. chainsaw stays a copied template; every path is template-owned or app-owned

- **Status:** Accepted (stay a copied template, no packages), Proposed (the ownership split, separate migration sets, `chainsaw update`)
- **Date:** 2026-12-08

## Context

Each app starts as a copy of chainsaw, with the template as `upstream` and its history kept so updates merge with `git pull upstream main` ([0030](0030-each-app-its-own-github-repo.md)). chainsaw is then the app's framework and tooling, living in the app's own folder.

Nothing yet says which files belong to the template and which to the app, so each update will conflict more as the app grows. Concrete clashes today:

- **ADRs:** kickoff writes the app's decisions into `docs/adr/`, numbered after chainsaw's. The app's first ADR is `0031`, and so is chainsaw's next one.
- **Migrations:** chainsaw's tables and the app's share `packages/db/migrations` and one Drizzle journal. A template migration `0002_*` arriving after the app's `0002_notes` conflicts in the journal and snapshots, and renumbering a migration that staging or production has already applied is unsafe.
- **Agent docs:** `CLAUDE.md` tells agents to tick `docs/ROADMAP.md` and add to `docs/STACK.md`. In an app, those are chainsaw's own plan and defaults, so an agent would edit the template's files.
- **Fixes don't flow back:** a framework bug fixed inside an app stays there.

## Decision

**chainsaw stays a template you copy.** No npm packages, not even for the tooling (see Alternatives).

**Every path is template-owned or app-owned.**

- **Template-owned:** the app doesn't edit these; updates replace them.
  - Tooling: `tools/`, `apps/assistant`, `packages/agent-skills`, `packages/config`, `infra/`.
  - Root build configs: `tsconfig.base.json`, `eslint.config.ts`, `turbo.json`, `.prettierrc.json`, `.editorconfig`, `.gitattributes`.
  - The framework's own files inside the mixed packages: auth, middleware, health and `me` in `apps/api`; sign-in, settings and the debug menu in `apps/app`; the framework's tables, contracts and client methods.
  - chainsaw's docs: `CLAUDE.md`, `GLOSSARY.md`, `docs/*.md`, `docs/adr/`, `docs/agents/`.
- **App-owned:**
  - `chainsaw.config.ts`, `.env.example` additions.
  - Each feature's own files, which the feature recipe already keeps separate (`schema/notes.ts`, `routes/notes.ts`, `app/notes.tsx`, …).
  - The app's docs and migrations (below).
- **Shared, by necessity:**
  - Small registration lists edited by both sides: `schema/index.ts`, mounting routers in `app.ts`, `telemetry/src/events.ts`, app navigation.
  - `package.json` and `pnpm-lock.yaml`.

  Keep each registration a one-line entry so merges stay line-level. `pnpm install` resolves lock-file conflicts.
- The list lives in code next to `TEMPLATE_REPO` (`packages/config/src/template.ts`), so tools can read it.

**The app's own docs live in `docs/app/`:**

- its ADRs: `docs/app/adr/`, numbered from `0001`
- its glossary: `docs/app/GLOSSARY.md`
- its stack departures: `docs/app/STACK.md`
- its rules for agents: `docs/app/RULES.md`, imported from `CLAUDE.md` with `@docs/app/RULES.md`

`docs/SPEC.md` and GitHub issues are the app's plan, and `docs/ROADMAP.md` stays chainsaw's.

`CLAUDE.md` tells agents which repo they're in. If `origin` is the template, they're developing chainsaw. Otherwise they're in an app: chainsaw's docs are read-only references, and the app's go in `docs/app/`.

**Two migration sets:**

- chainsaw's tables keep `packages/db/migrations` (template-owned).
- The app's tables get their own folder and Drizzle config (`packages/db/app-migrations`, with its own migrations table).
- The migrator applies chainsaw's set first, then the app's.
- App tables still reference `users` with `onDelete: "cascade"`. Drizzle emits the foreign key by table name.
- To verify in a spike before building: generation of the app set must ignore the framework tables.

**`chainsaw update` merges the template in.** It:

1. fetches `upstream`;
2. merges `upstream/main` with git;
3. runs `pnpm install`, which resolves the lock-file conflict;
4. runs `pnpm check`;
5. lists any edits the app has made to template-owned paths.

Conflicts are left for the person or agent, as with any git merge. It's a thin wrapper around git, not our own merge logic.

**Fixes go to chainsaw first.** A framework bug found in an app is fixed in a chainsaw checkout, then pulled in with `chainsaw update`. If it was already fixed in the app, the fix is cherry-picked onto chainsaw. That works because the histories are shared, provided template-owned changes are committed separately from app changes. `chainsaw doctor` flags edits to template-owned paths ("local patches") so they're sent upstream rather than kept.

## Alternatives considered

- **Publish the framework as npm packages** (all of it, or only the tooling: CLI, Assistant, lint/tsconfig presets). Updates would be version bumps, fixes would reach every app, and the framework's docs would stay out of the app's folder. Rejected for these reasons:
  - Most of chainsaw is scaffolding the app takes over (screens, server structure, schema, infra, docs). A package can't deliver files the app then edits, so a copy step remains either way.
  - Agents could no longer fix framework code in place. Every fix becomes publish, then bump in each app.
  - Versioning, changelogs, breaking-change policy and a publishing account are a recurring cost for one owner with a few apps.
  - Customising a package needs extension points designed in advance. With a copy, you edit.
- **A merge tool of our own (per-file strategies, three-way merges in code):** rebuilds git. A clear ownership split makes plain `git merge` enough.
- **Never update apps; copy once and diverge:** simplest, but every later template fix (today's Windows fixes, for example) would have to be repeated in each app by hand.
- **Move chainsaw's docs into `docs/chainsaw/`:** the same separation, but rewrites every link in `CLAUDE.md`, the skills and the ADRs. The app's docs are new, so moving those is cheaper.

## Consequences

- Most template updates merge without conflicts. What remains: lock files (resolved by `pnpm install`) and one-line registration lists.
- **Migrations:** template migrations never collide with an app's. Existing apps (none yet) would need their app tables moved to the new set once, so this should be done before the first real app.
- **Kickoff and `/domain-modeling`** write to `docs/app/` instead of `docs/adr/`, `GLOSSARY.md` and `docs/STACK.md`. `packages/agent-skills`, `docs/agents/domain.md` and `CLAUDE.md` change to match.
- An app can still edit a template-owned file when it must. `chainsaw doctor` lists those edits, and each one is either sent upstream or accepted as a lasting difference that will conflict on updates.
- **Discipline:** keep template-owned changes in separate commits from app changes, or cherry-picking a fix back gets messy.
