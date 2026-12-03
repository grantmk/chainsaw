# 0026. Agent skills: referenced and pinned, installed at kickoff

- **Status:** Accepted
- **Date:** 2026-12-03

## Context
Apps built from chainsaw are built mostly by AI agents. Well-made skills (SKILL.md files, the agentskills.io open standard read by Claude Code, Codex, Cursor, Gemini CLI, Copilot and others) give those agents repeatable processes: grilling an idea, writing specs and ADRs, test-first work, bug diagnosis, security review, and framework know-how (Expo, React Native, Playwright, WordPress).

The owner wants these embedded in the stack from the moment a new project is kicked off, **referenced rather than downloaded** into the template.

## Decision
- **Declare, don't vendor.** The curated skills are listed in the root `package.json` `"skills"` field, each as `{ source, ref, skills }` with `ref` a **full 40-character commit SHA**. Nothing is downloaded into the template.
- **The [`skills` CLI](https://github.com/vercel-labs/skills)** (MIT, Vercel; pinned devDependency) fetches them: `pnpm skills:sync` during kickoff writes `skills-lock.json` (commit, content hash per skill) and links every skill for Claude Code (`.claude/skills/`) and the shared `.agents/skills/` read by Codex, Cursor, Gemini CLI, Copilot and others. The downloaded files are git-ignored; the lock file is committed. Telemetry is off (`DISABLE_TELEMETRY=1`).
- **chainsaw's own skills** (`chainsaw-kickoff`, `chainsaw-feature`, `chainsaw-trace`) live in the workspace package `packages/agent-skills` and are referenced as `npm:@chainsaw/agent-skills`, so the same tool links them. They work in the template without downloading anything (`pnpm skills:local`).
- **`pnpm bootstrap`** links only chainsaw's own skills in the template, and restores the full pinned set once a project has been kicked off (the lock then has remote entries).
- **Updates are deliberate:** `pnpm skills:update` reports newer upstream commits; a human reviews the upstream diff (skills run with the agent's full permissions), changes the `ref`, re-syncs and commits the lock. Nothing auto-updates.
- **The curated set and the exclusions** are in [`docs/SKILLS.md`](../SKILLS.md). Every reference was validated with a real sync (33 of 33 skills resolved at their pinned commits) on 2026-12-03.
- **Repo conventions match the skills:** ADRs live in `docs/adr/` (moved from `docs/decisions/`, which Matt Pocock's `domain-modeling` skill would not find), the glossary in `GLOSSARY.md`, and `docs/agents/` says where skills read and write.

## Alternatives considered
- **Copy skills into the repo:** stale copies, licence obligations (Trail of Bits is CC-BY-SA, WordPress GPL), and against the owner's wish.
- **Claude Code plugin marketplaces** (`extraKnownMarketplaces` / `enabledPlugins` in `.claude/settings.json`): native for Claude Code, but each person installs manually, it's Claude-only, and plugins auto-update by default, which defeats pinning. Fine for an individual's own extras.
- **Our own manifest + installer script:** rebuilding what the `skills` CLI's package.json field and lock file already do.
- **Install everything from each source** (e.g. all of `expo/skills`): pulls in skills that contradict our decisions (EAS, Next.js, raw PostHog calls).

## Consequences
- Every app starts with the same, reviewed agent toolkit, reproducible from `package.json` + `skills-lock.json`.
- Skills run with full agent permissions: a pin bump is a code review, and the `skills` CLI's security audit warnings must be read, not bypassed.
- Skill names are the `name` in each SKILL.md's frontmatter, which can differ from its folder (Vercel's are prefixed `vercel-`).
- Editing chainsaw's own skills changes their hash: run `pnpm skills:local` and commit `skills-lock.json` with the edit.
- Symlinks are the default; on Windows without symlink support, sync with `--copy`.
