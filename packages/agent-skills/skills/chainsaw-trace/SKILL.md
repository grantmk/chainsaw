---
name: chainsaw-trace
description: Tracing a bug report, error code (ERR-…), request ID, missing email, or admin action through an app built from chainsaw.
---

# Trace a problem to its cause

Every request, email and admin action carries a `requestId`; follow it. The ID formats and tools are in `docs/DEBUGGING.md`; an app's own gotchas are in `docs/app/DEBUGGING.md`.

1. **Get the ID.** An error code `ERR-3F9A1C2B` is the first 8 hex characters of the `requestId`. "Copy diagnostics" from the debug menu gives the user, version, sha, channel and recent request IDs.
2. **Find the request.** Locally: the API log (pretty-printed) or `pnpm dev` output. Staging/production: `kamal app logs -d <env> --grep <requestId>`. The log line holds status, duration and `userId`.
3. **Follow the side effects.** Emails: `email_log` by `request_id` or `to` (status `blocked`/`failed`/`bounced` and `error` explain it; Mailpit locally). Admin actions: `audit_log`. Server errors: PostHog exceptions filtered by `requestId`.
4. **Identify the build.** `version`, `gitSha` and channel on the event or `/health`. Check whether a newer build already fixes it.
5. **Reproduce.** Use `/diagnosing-bugs`: a failing test that goes red on this exact bug, then the fix.

**Done when** the cause is named with evidence (log line, row, or failing test), the fix is green, and a recurring cause is recorded: under "Known gotchas" in `docs/DEBUGGING.md` when the cause is in chainsaw's code (in an app, fixed in chainsaw itself), else in `docs/app/DEBUGGING.md`.
