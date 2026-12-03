# 0023. One database, no content system: app content is code or admin-edited rows

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** [0014](0014-content-data-promotion.md) (content releases, the `content` schema flow, the content editor and release/apply tooling)

## Context
[0014](0014-content-data-promotion.md) planned a system for promoting app content development → staging → production. The owner's view:
- Apps are built mostly by AI agents, and most "content" is really app behaviour, so it lives in code.
- When an app does need editable data, an agent can add admin pages to edit it.
- **All app data (content and users) should live in one database**, so an app is easy to move.

## Decision
- **One Postgres database per environment** holds everything for that app: users, app data, and any editable content. Moving an app means moving one database.
- **App content comes in two forms:**
  1. **Content as code** (the default): screens, copy, reference data and seed data live in the repo, in code, JSON or migrations. It ships through `chainsaw ship` like everything else.
  2. **Admin-edited data:** when something needs editing without a code change, an agent adds **admin pages** for those tables (react-admin, [0024](0024-react-admin.md)). Edits go through our API (the "only the API touches the database" rule stays), straight into that environment's database. Usually that's production.
- **Safety for admin edits:**
  - every change is written to the audit log
  - nightly backups
  - tables that need review before going live get a simple `published` flag, so drafts aren't shown to users
- **Uploaded media** (images etc. added through admin pages) goes to the public R2 media bucket (`media.<domain>`).
- Removed:
  - the `content` schema flow
  - `chainsaw content release/apply/pull`
  - content trains and thresholds
  - `CONTENT_VERSION`
  - the development-only content editor

## Alternatives considered
- **Content releases ([0014](0014-content-data-promotion.md)):** more machinery than these apps need.
- **A CMS (Payload, WordPress):** a second system and a second store for app data, which breaks "one database".

## Consequences
- Simpler: no content tooling at all.
- Admin edits go live in the environment where they're made. There's no staging preview of production edits, other than the `published` flag.
- Customer data still never moves between environments. Development and staging keep using seed data from the repo.
