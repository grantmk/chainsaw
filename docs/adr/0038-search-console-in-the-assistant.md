# 0038. Search Console search terms in the Assistant, read with Google's newest fields

- **Status:** Accepted
- **Date:** 2026-12-12
- **Amends:** [0036](0036-search-console-keywords.md) (where the report runs, how it signs in, what it reads). The provisioning half of 0036 (enabling APIs, DNS verification, sitemap) is unchanged and still Phase 7.

## Context
[0036](0036-search-console-keywords.md) planned `pnpm chainsaw search-terms` reading Search Console with a service account whose key the secrets manager holds. Three things have changed since:

- **The owner never types commands** ([0037](0037-owner-runs-everything-from-the-assistant.md)). They need a button that shows the list.
- **The secrets manager doesn't exist yet** (Phase 7). The report should work now.
- **Google's Search Analytics API grew** (checked 2026-12-12 against the [query reference](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) and the [16 Nov 2026 post](https://developers.google.com/search/blog/2026/11/search-analytics-api-update)):
  - `brandedClassification` (`BRANDED` / `NON_BRANDED`):
    - data from 2026-02-21;
    - only for eligible top-level properties with enough volume; others get zero rows.
  - `scope: "generativeAi"`: performance inside Google's generative AI features.
    - Data from 2026-05-18.
    - No `position`.
  - `type: "webMultimodal"`.
  - `filterLists`.

  The generated Node client, `@googleapis/searchconsole` 11.1.0 (2026-12-03), has no `scope` field.

## Decision
- **Where it runs.** The Assistant's **Search terms** step:
  - you connect a key once;
  - a **Get search terms** button runs `chainsaw search-terms` on the Assistant's runner;
  - the page shows the "Write about these" list and every term.

  The command is the same code, for agents. It writes `docs/app/search-terms.md` (for agents writing articles) and `.chainsaw/search-terms.json` (for the page).
- **Signing in.** A service-account key, chosen in the Assistant.
  - It's kept git-ignored at `.chainsaw/secrets/search-console-key.json`, owner-only file mode, and never printed or sent back to the page.
  - The page shows only its email (to add in Search Console) and project. It moves to the secrets manager when Phase 7 builds it.
  - Read-only scope (`webmasters.readonly`).
- **How it calls Google.** We call the REST API directly with our own Zod schemas, and use `google-auth-library` only to sign the token.

  The generated client lags new fields (it has no `scope`). The API is five calls, so a client buys nothing.
- **Your brand's own searches** stay out of the ideas, because they're people looking for you, not topics.
  - When Google classifies the property (`brandedClassification` returns rows), that decides.
  - Otherwise we match the words of the app's name. The report says which method it used.
- **Google's AI features** (`scope: "generativeAi"`) are shown as their own clicks and impressions figure. If Google refuses the call, the report notes it and goes on.
- **No Google Cloud, or keys blocked?** The page takes Search Console's own CSV export (Performance → Export) and makes the same report from it, without the per-page and trend parts.

## Alternatives considered
- **`@googleapis/searchconsole`.** It's maintained, but its request type is missing `scope`, and it would keep lagging Google's additions.
- **"Sign in with Google" (OAuth) in the Assistant instead of a key.** It needs an OAuth consent screen and client.
  - In *Testing*, refresh tokens expire after 7 days.
  - Published unverified, it shows an "unverified app" warning.

  That's more setup and worse upkeep than one key file.
- **Waiting for the secrets manager.** The owner would get nothing until Phase 7. The key file moves there unchanged when it exists.

## Consequences
- The owner's one-time steps happen in Google's own pages, linked from the step:
  - turn on the API;
  - create the service account and its JSON key;
  - add its email in Search Console.
- **Organizations created on or after 2024-05-03** block service-account keys by default (`iam.disableServiceAccountKeyCreation`). There, the CSV export is the way in. A personal Google account's project isn't affected.
- Google keeps at most 50,000 rows a day per search type, and returns the top ones. The client pages 25,000 at a time up to that.
- Branded classification and AI-feature numbers may be empty for small or new sites. The report says so instead of failing.
