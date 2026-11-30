# CLAUDE.md

chainsaw is a reusable starter for shipping one app to iOS, Android, web, Mac App Store and Microsoft Store, with a Node/Express/Postgres backend. Each new app starts as a copy of it.

## Docs are the source of truth. Keep them current.

- `docs/STACK.md`: what every layer uses. Read before adding a dependency or tool.
- `docs/ARCHITECTURE.md`: repo layout and dependency rules.
- `docs/DEBUGGING.md`: tracing conventions (`requestId`, `userId`, version/sha) every feature must respect.
- `docs/PUBLISHING.md`: store requirements and release checklist.
- `docs/decisions/`: ADRs explaining *why*.

When you change something:
- Adding/swapping a library, service or tool → update `docs/STACK.md`, and add an ADR in `docs/decisions/` (use the template in its README) if it's a meaningful choice. Never edit an accepted ADR's reasoning. Supersede it with a new one.
- Changing layout or package boundaries → update `docs/ARCHITECTURE.md`.
- Finishing a roadmap item → tick it in `docs/ROADMAP.md`.
- Fixing a bug whose cause could recur → add a line to "Known gotchas" in `docs/DEBUGGING.md`.
- Don't record decisions only in code comments or commit messages.

## Rules

- TypeScript strict everywhere. Request/response shapes live as Zod schemas in `packages/shared`. Don't duplicate types on either side.
- Only `apps/api` touches the database. Clients (including admin) go through the API.
- Keep app-specific names and IDs in `chainsaw.config.ts`, never hard-coded.
- Analytics events and errors go through `packages/telemetry`, never raw PostHog calls.
- DB migrations must be backwards-compatible for at least one release (old app versions stay installed).
- For a bug: reproduce it with a failing test first, then fix.
- Never commit secrets. Add new env keys to `.env.example` and to the env Zod schema.
