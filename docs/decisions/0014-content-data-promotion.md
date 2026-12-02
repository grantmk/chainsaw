# 0014. Content data: authored in development, promoted as releases to staging and production

- **Status:** Superseded by [0023](0023-one-database-no-content-system.md)
- **Date:** 2026-11-30
- **Refines:** [0013](0013-environments-and-automatic-promotion.md) (which said data never moves between environments; that stays true for customer data only)

## Context
Many apps ship **content**: data the app provides rather than data about users. Examples: articles in an informational app, a product catalogue, reference tables, quiz questions, lookup lists. This content has to be created, checked, and then moved **development → staging → production**, the same way code is.

Customer data (accounts, anything a user created, anything about a person) must never move between environments ([0013](0013-environments-and-automatic-promotion.md)). The two kinds of data therefore need to be clearly separated, and content needs its own promotion mechanism.

## Decision

### Two kinds of data, kept apart
| | **Content** | **Customer data** |
| --- | --- | --- |
| Examples | Articles, catalogue, reference data | Accounts, sessions, user-created items, bookmarks |
| Postgres schema | `content` | `app` |
| Written in | **development only** (and local) | Each environment, by its own users |
| Moves between environments | **Yes**, as versioned releases, dev → staging → production (and copied down freely) | **Never** |
| May reference the other? | No: content never refers to customers | Yes: e.g. a bookmark points at an article by its stable ID |

- Content rows use **stable UUIDs** created at authoring time, never auto-increment IDs. Customer data in production can then point at content, and those links survive every promotion.
- Content must never contain personal data. Enforced by schema design + review; content Zod schemas live in `packages/shared`.

### Authoring
- **In development (your local machine)**, through the admin dashboard's content editor or the admin API (which scripts and AI agents can also use, e.g. bulk imports or generated content).
- **Or content-as-code:** for apps whose content is written by developers or agents, files under `content/` in the repo (Markdown/JSON) can be the source instead. The release mechanism below is identical either way. Choose per app in `chainsaw.config.ts`.

### Content releases
A **content release** is an immutable snapshot of the `content` schema:
- `chainsaw content release` exports every content table as ordered NDJSON (one JSON record per line), plus a manifest containing:
  - version (e.g. `c2026.11.30-3`)
  - source commit / environment
  - the **minimum database migration** it needs
  - row counts
  - a SHA-256 hash per file
- Stored in a private R2 bucket (`<app>-content`, `releases/<version>/`), bucket-locked so a release can't change after it's cut.
- **Media** (images, audio, PDFs) is stored once in a public R2 bucket on `media.<domain>`, named by content hash (`<sha256>.<ext>`). Every environment uses the same immutable URLs, so media never has to be copied during promotion.

### Applying a release
`chainsaw content apply --env <env> --release <version>`:
1. Check the target environment's migrations are at or past the release's minimum (code deploys first, content follows).
2. Validate every row against the content Zod schemas and check internal references.
3. In **one transaction**: upsert by UUID; **archive** (soft-delete) rows that are absent from the release rather than deleting them, because customer data may reference them; record the active `content_version`.
4. Readers see the old content or the new content, never a mix.

Re-applying the same release changes nothing, and **rollback = apply the previous release**.

### Read-only outside development
- In staging and production the admin content editor is disabled, and the API's database role has **read-only** access to the `content` schema.
- Only the separate `content_importer` role (used by `chainsaw content apply`) can write content there.
- This guarantees one-way flow: a quick edit in production can't be silently overwritten by the next release, because there are no edits in production.

### Promotion
Content promotes like code, immediately once checks pass ([0019](0019-immediate-promotion-any-dev-os-any-server.md)):
- **development → staging:** automatic when a release is cut (an editor clicks **Publish**, or nightly if content changed).
- **staging → production:** automatic as soon as all of these pass:
  - schema + reference validation
  - the content smoke tests (key API endpoints and pages render)
  - a **safety check**: a release that archives more than a set share of rows (e.g. 10%) or changes row counts drastically **waits for approval**, which guards against an accidental wipe

Content fixes are authored in development and released the same way; they reach production minutes later.

### Clients
- The API exposes the active `contentVersion` (also in `/health` and in telemetry as `CONTENT_VERSION`).
- Responses are cacheable by version (ETag), so apps can cache content offline and refresh only when the version changes.
- Optional per app: bundle a content snapshot into app builds for first-launch offline use.

### Copying down
Content isn't customer data, so it can flow **down** freely: `pnpm content:pull --env development` loads the latest release into a local database. A brand-new environment starts from the latest production release.

## Alternatives considered
- **Copy database dumps between environments:** blunt, impossible to keep separate from customer data, and no review or rollback. Rejected.
- **Write content directly in production (CMS-style):** simplest for editors, but skips staging, can't be tested before users see it, and conflicts with the promotion model. Rejected as the default.
- **A headless CMS SaaS** (Contentful, Sanity etc.): good editing experience, but another vendor and cost, content outside our Postgres, and it doesn't follow our environments. Could be added as a content *source* that feeds `chainsaw content release` if an app needs rich editing.
- **Content in database migrations:** works for tiny reference tables, but mixes schema history with editorial changes and makes rollback awkward. Fine only for truly static lookup values (e.g. country codes).

## Consequences
- Editors work in development and see their changes in staging before production, with the same safety net as code.
- Code that reads content must tolerate the previous content release, because code and content promote separately. The minimum-migration check covers the reverse case (new content needing new code).
- Archived content stays in the database, so referenced rows never vanish under customers. A periodic cleanup of unreferenced archived rows can come later.
- One more R2 bucket (`content`) and one more public bucket/domain (`media.<domain>`) per app, both created by `chainsaw provision`.
