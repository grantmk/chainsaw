# 0003. Backend: Express + PostgreSQL + Drizzle; REST with shared Zod schemas

- **Status:** Accepted (Node, Express, Postgres: given requirements) · Proposed (Drizzle, API contract approach, pg-boss). Migrations now run via Kamal's pre-deploy hook, not CI ([0022](0022-kamal-deploys.md))
- **Date:** 2026-11-30

## Context
Node.js, Express and Postgres are given. Still to decide: how to talk to the database, how clients and server agree on the API shape, and how to run background work.

## Decision
- **Express 5** (native async error handling) on the current Node.js Active LTS.
- **Drizzle ORM** for the schema-in-TypeScript, SQL-like query builder; **drizzle-kit** generates SQL migration files, which are committed and reviewed.
- **REST API** whose request/response shapes are **Zod schemas in `packages/shared`**. Express middleware validates with them. `packages/api-client` is a small typed `fetch` wrapper built on the same schemas. An **OpenAPI** document is generated from the schemas for docs and tooling.
- **pg-boss** for background jobs (emails, cleanup, scheduled tasks). It uses Postgres as the queue, so there's no Redis to run.
- API routes are versioned by prefix (`/v1/...`) because old app versions stay installed.

## Alternatives considered
- **Prisma:** good DX, but heavier, with its own schema language and more abstraction between you and the SQL. Drizzle keeps the generated SQL obvious, which helps debugging.
- **Kysely:** an excellent query builder, but no schema/migration story built in. Drizzle covers both.
- **tRPC / oRPC:** great end-to-end types, but RPC-shaped. Plain REST + shared Zod gets most of the type safety while staying debuggable with curl, readable in logs, and usable by any future non-TS client. oRPC is worth a second look if the hand-written client grows painful.
- **Redis + BullMQ:** more throughput than needed; adds infrastructure.

## Consequences
- Migrations are plain SQL files in git: reviewable, and they run in CI before deploy.
- Schema changes must be backwards-compatible for at least one release (expand → migrate → contract).
- The API is the only thing that touches the DB.
