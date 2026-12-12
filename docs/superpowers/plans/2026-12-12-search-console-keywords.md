# Search Console keywords Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The owner presses **Get search terms** in the Assistant and sees which Google searches bring people to the marketing site, plus a ranked "Write about these" list of articles to write or pages to fix.

**Architecture:** The code is in `tools/chainsaw/src/search-console/`. It's a thin Search Console REST client plus a pure analysis function, and `chainsaw search-terms` writes `docs/app/search-terms.md` (for agents) and `.chainsaw/search-terms.json` (for the Assistant). The Assistant gets a **Search terms** step:
- connect: choose the key file, check the connection;
- a runner part whose button runs the report;
- a view of the JSON.

Without Google Cloud, the same report reads Search Console's CSV export.

**Tech Stack:**
- `google-auth-library` 11.4 (service-account token only);
- `fetch` to the REST API, with Zod schemas for request and response;
- `fflate` (to unzip the CSV export);
- the existing Assistant: Express, React, shadcn, TanStack Query, the runner.

**Spec:** [ADR 0036](../../adr/0036-search-console-keywords.md) plus ADR 0038 (written in Task 1), and the research facts below.

## What Google's docs say today (checked 2026-12-12)

Official sources, read today:
- [searchanalytics.query reference](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
- [Usage limits](https://developers.google.com/webmaster-tools/limits)
- [Paging "all your data"](https://developers.google.com/webmaster-tools/v1/how-tos/all-your-data)
- [Search Analytics API update, 16 Nov 2026](https://developers.google.com/search/blog/2026/11/search-analytics-api-update)
- [Branded queries filter, Nov 2025 / Mar 2026](https://developers.google.com/search/blog/2025/11/search-console-branded-filter)
- [Sites](https://developers.google.com/webmaster-tools/v1/sites)
- [Site Verification](https://developers.google.com/site-verification/v1/getting_started)
- [Authorizing](https://developers.google.com/webmaster-tools/v1/how-tos/authorizing)
- [Service account keys](https://docs.cloud.google.com/iam/docs/keys-create-delete)

**The query call**
- It's `POST https://www.googleapis.com/webmasters/v3/sites/{siteUrl}/searchAnalytics/query`. The scope is `https://www.googleapis.com/auth/webmasters.readonly`.
- The body takes `startDate`/`endDate` (Pacific time, inclusive), `dimensions[]`, `type`, `scope`, `dimensionFilterGroups[]`, `aggregationType`, `rowLimit` (1–25,000, default 1,000), `startRow` and `dataState`. `searchType` is deprecated; use `type`.

**Dimensions**
- `query`, `page`, `country`, `device`, `searchAppearance`, `brandedClassification`, `date`, `hour`.
- `searchAppearance` can't be grouped with other dimensions.
- `hour` needs `dataState: "hourly_all"`.

**New since November 2026** (none of it is in ADR 0036):
- `brandedClassification` (`BRANDED` / `NON_BRANDED`):
  - `equals` only;
  - can't be combined with a `query` filter;
  - data from 2026-02-21;
  - only for eligible top-level properties with enough volume. Others get **zero rows**, not an error.
- `type: "webMultimodal"`: Lens, Circle to Search and image uploads.
- `scope: "generativeAi"`: performance inside Google's generative AI features.
  - Works with `type` web, webMultimodal or discover.
  - Data from 2026-05-18.
  - **No `position`** in its rows.
- `dimensionFilterGroups[].filterLists[]`: `{ dimension: "country" | "device", expressions: string[] }`.

**Rows and data state**
- Sorted by clicks, highest first.
- "Does not guarantee to return all data rows but rather top ones."
- At most **50,000 rows a day per search type**, so page with `startRow` in steps of 25,000.
- `dataState`: `final` (default, complete days only), `all`, or `hourly_all`.
- With `all`, `metadata.first_incomplete_date` marks the days that are still changing.

**Limits**
- Search Analytics: 1,200 queries a minute per site and per user; 40,000 a minute and 30M a day per project.
- There's also a "load" quota with no published number. Grouping or filtering by page or query costs the most. If it's exceeded, wait 15 minutes.

**Sites**
- `sites.list` returns `siteUrl` plus `permissionLevel`: `siteOwner`, `siteFullUser`, `siteRestrictedUser` or `siteUnverifiedUser`.
- A Domain property is `sc-domain:example.com`.

**Generated Node client**
- `@googleapis/searchconsole` 11.1.0 (2026-12-03) **has no `scope` field** in its request type.
- **So we don't use it.** We call REST with our own Zod schemas and use `google-auth-library` only for the token. Its request fields would otherwise go stale every time Google adds something.

**Auth**
- Google's auth page says only "an authenticated user" may call the API.
- In practice a service account works once it's added as a user of the property (*Settings → Users and permissions*, Restricted is enough). That's the long-standing, widely used route.
- Terraform and Pulumi also verify domains with service accounts through the Site Verification API.

**Service-account keys**
- Google Cloud **organizations created on or after 2024-05-03 block key creation by default** (`iam.disableServiceAccountKeyCreation`).
- A personal Google account's project has no organization, so it isn't affected.
- If key creation is blocked, the CSV path is the way in. The Assistant says so in plain words.

**OAuth sign-in instead of a key** (rejected):
- An OAuth client in **Testing** gives refresh tokens that expire after **7 days**.
- **In production** status without verification shows an "unverified app" warning.
- Either way it's more setup for the owner than one key file, with nothing gained.

**What the API doesn't have**
- Query groups (the AI topic clusters in the Insights card) have no API.
- That's why we group terms ourselves (Task 2).

**Retention**
- About 16 months, per Search Console's help.
- The API reference doesn't state it, so the window picker stops at 180 days, with a matching previous period for comparison.

## Global Constraints

- **The owner never types commands.** Everything owner-facing is a button or link in the Assistant. Tell the owner button names, never commands (ADR 0037).
- **Never print, log or return the private key.**
  - The key file is stored at `.chainsaw/secrets/search-console-key.json`. `.chainsaw/` is already git-ignored.
  - Write it with mode `0o600` where the OS supports it.
  - API responses carry only `client_email` and `project_id`.
- **Read-only.** Only `webmasters.readonly`. No writes to Search Console in this plan: no sitemap submit, no verification. Those are Phase 7 provisioning.
- **TypeScript strict; no `any`.** Parse every Google response and every file with Zod.
- **Tests never call Google.** Every network call goes through an injectable `fetch` and token source.
- **Data window**
  - `endDate` = today in `America/Los_Angeles` minus 3 days.
  - `dataState: "final"`.
  - `type: "web"`.
  - Day choices: 28, 90 (default) or 180.
- **Branded terms** are kept out of the ideas.
  - Use Google's `brandedClassification` when it returns rows.
  - Otherwise match the app name from `chainsaw.config.ts` (words of 3 or more letters, regex-escaped, case-insensitive).
  - The report says which method it used.
- **Plain words** in every message the owner sees. No HTTP codes alone.
- Run `pnpm check` and the Assistant's e2e before each push. Work on `main`. Commit text is about the change only.

## Review Focus

1. **A new site with no data yet** (zero rows): the report says "Google has no search data for this site yet. It usually takes a few weeks after launch" and shows no empty tables. *Test: Task 2 `empty input`, Task 6 e2e.*
2. **A key that isn't a user of the property, or the wrong property** (`https://` vs `sc-domain:`, `www`):
   - `chooseProperty` picks the right one;
   - otherwise the owner sees the service account's email with a Copy button, and a link to Search Console's Users page.

   *Test: Task 1 `chooseProperty` cases, Task 5 `no access`.*
3. **The wrong JSON file chosen** (an OAuth client file, a Play key, random JSON, a file over 20 KB): the Assistant refuses it in plain words and never echoes its contents. *Test: Task 5 `rejects…`.*
4. **The CSV export in another UI language, or with `%` CTRs and `,` thousands separators**: columns are read by position (query, clicks, impressions, CTR, position), not by header text. *Test: Task 3.*
5. **App names or queries with regex characters or emoji** (`C++ Notes`, `café`, `🍕 app`): the name-match fallback escapes them and doesn't throw. *Test: Task 2 `brand fallback escapes`.*

---

### Task 1: Search Console client, the decision, and the docs

**Files:**
- Create:
  - `docs/adr/0038-search-console-in-the-assistant.md`
  - `tools/chainsaw/src/search-console/key.ts`
  - `tools/chainsaw/src/search-console/client.ts`
  - `tools/chainsaw/src/search-console/property.ts`
  - `tools/chainsaw/src/search-console/client.test.ts`
- Modify:
  - `docs/adr/README.md` (index)
  - `docs/STACK.md` (google-auth-library, fflate)
  - `tools/chainsaw/package.json` (deps; `exports` adds `"./search-console": "./src/search-console/index.ts"`)
  - `docs/PROVISIONING.md` (the Search Console section: the manual path is now the Assistant's)

**ADR 0038 says:** it amends 0036 and doesn't edit its reasoning.
1. The owner-facing report lives in the Assistant's **Search terms** step. `chainsaw search-terms` is the same code, for agents.
2. Until the secrets manager exists, the key sits at `.chainsaw/secrets/search-console-key.json`. It moves to the secrets manager in Phase 7.
3. We call REST plus `google-auth-library`, not `@googleapis/searchconsole`, which is missing `scope`.
4. The branded split uses `brandedClassification`, with a name-match fallback.
5. AI-feature performance (`scope: "generativeAi"`) is shown as its own figure.
6. OAuth sign-in is rejected (7-day tokens in Testing, the unverified-app warning).
7. Note: organizations created on or after 2024-05-03 block keys. Use the CSV path there.

**Interfaces (Produces):**
```ts
// key.ts
export const serviceAccountKeySchema: z.ZodType<ServiceAccountKey>; // type === "service_account", project_id, client_email (email), private_key startsWith "-----BEGIN PRIVATE KEY-----", token_uri?: url
export type ServiceAccountKey = { type: "service_account"; project_id: string; client_email: string; private_key: string; token_uri?: string };
export const KEY_FILE = ".chainsaw/secrets/search-console-key.json";
export function readKey(root: string): Promise<ServiceAccountKey | null>;      // null if missing; throws KeyFileError if present but invalid
export function saveKey(root: string, raw: string): Promise<ServiceAccountKey>; // validates, writes 0o600; throws KeyFileError
export class KeyFileError extends Error { reason: "not-json" | "oauth-client" | "not-service-account" | "too-big" }

// client.ts
export type Site = { siteUrl: string; permissionLevel: "siteOwner" | "siteFullUser" | "siteRestrictedUser" | "siteUnverifiedUser" };
export type Dimension = "query" | "page" | "country" | "device" | "date" | "brandedClassification";
export type QueryRequest = { startDate: string; endDate: string; dimensions: Dimension[]; type?: "web"; scope?: "overall" | "generativeAi"; dataState?: "final" };
export type Row = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number | null };
export interface SearchConsole {
  listSites(): Promise<Site[]>;
  query(siteUrl: string, request: QueryRequest): Promise<Row[]>; // pages by 25,000 until a short page or 50,000 rows
}
export type ClientOptions = { fetch?: typeof fetch; token?: () => Promise<string>; apiBase?: string /* default https://www.googleapis.com/webmasters/v3 */ };
export function createSearchConsole(key: ServiceAccountKey, options?: ClientOptions): SearchConsole;
export class SearchConsoleError extends Error {
  code: "api-disabled" | "no-access" | "key-revoked" | "busy" | "other";
  link?: string; // e.g. https://console.cloud.google.com/apis/library/searchconsole.googleapis.com?project=<project_id>
}

// property.ts
export function chooseProperty(sites: Site[], domain: string): Site | undefined;
export function usersPageUrl(siteUrl: string): string; // https://search.google.com/search-console/users?resource_id=<encoded siteUrl>
```
The default `token` uses `new JWT({ email, key, scopes: ["https://www.googleapis.com/auth/webmasters.readonly"] })` from `google-auth-library` and calls `getAccessToken()`.

**Error mapping**, read from Google's `{ error: { code, status, message, details[].reason } }`:
- `SERVICE_DISABLED` / `accessNotConfigured` → `api-disabled`, with the enable link.
- 403 on a site → `no-access`.
- `invalid_grant` from the token → `key-revoked`.
- 429 / `RESOURCE_EXHAUSTED` → `busy` ("Google asked us to slow down: try again in 15 minutes").

- [ ] **Step 1: Write the failing tests** in `client.test.ts`, using a fake `fetch` that records requests:
  - `query pages until a short page`: the fake returns 25,000 rows and then 10. Expect two requests with `startRow` 0 and 25000, and 25,010 rows back.
  - `query stops at 50,000 rows`: the fake always returns 25,000. Expect two requests.
  - `siteUrl is encoded in the path`: `sc-domain:example.com` → `/sites/sc-domain%3Aexample.com/searchAnalytics/query`.
  - `missing position becomes null` (generativeAi rows).
  - `maps SERVICE_DISABLED to api-disabled with the project's enable link`.
  - `maps 403 to no-access`; `maps 429 to busy`; `maps invalid_grant to key-revoked`.
  - `chooseProperty`:
    - prefers `sc-domain:example.com`, then `https://example.com/`, then `https://www.example.com/`, then the `http://` forms;
    - ignores `siteUnverifiedUser`;
    - returns `undefined` for no match.
  - `serviceAccountKeySchema`:
    - rejects `{ installed: { client_id } }` (an OAuth client) as `oauth-client`;
    - rejects `{ type: "authorized_user" }` as `not-service-account`.
- [ ] **Step 2: Run** `pnpm --filter @chainsaw/cli test search-console`. Expect FAIL (modules missing).
- [ ] **Step 3: Implement** `key.ts`, `client.ts`, `property.ts` and `index.ts` (re-exports). Add `google-auth-library@^11.4.0`.
- [ ] **Step 4: Run** the tests. Expect PASS.
- [ ] **Step 5:** Write ADR 0038, the index line, the STACK rows and the PROVISIONING change. Run `pnpm check`, then commit: "Search Console client: service-account key, paged queries, plain errors".

### Task 2: Turning rows into "Write about these"

**Files:**
- Create:
  - `tools/chainsaw/src/search-console/analyse.ts`
  - `tools/chainsaw/src/search-console/report.ts` (the Zod schema)
  - `tools/chainsaw/src/search-console/analyse.test.ts`

**Interfaces:**
- Consumes: `Row` (Task 1).
- Produces:
```ts
// report.ts
export const searchTermsReportSchema: z.ZodType<SearchTermsReport>;
export type Term = { query: string; clicks: number; impressions: number; ctr: number; position: number; topPage: string | null; pages: { page: string; impressions: number }[]; previousImpressions: number | null };
export type IdeaKind = "almost-there" | "shown-not-chosen" | "no-page" | "rising";
export type Idea = { kind: IdeaKind; lead: string; terms: string[]; clicks: number; impressions: number; position: number; page: string | null; why: string; score: number };
export type SearchTermsReport = {
  generatedAt: string; source: "api" | "csv"; property: string | null;
  window: { start: string; end: string; days: number };
  totals: { clicks: number; impressions: number };
  ai: { clicks: number; impressions: number } | null;
  brandMethod: "google" | "name-match";
  ideas: Idea[]; terms: Term[]; branded: Term[]; notes: string[];
};
// analyse.ts
export type AnalysisInput = {
  byQuery: Row[];            // dimensions [query]
  byQueryPage: Row[] | null; // dimensions [query, page]; null from CSV
  previous: Row[] | null;    // dimensions [query], the window before
  branded: Row[] | null;     // dimensions [query, brandedClassification]; [] or null = not available
  ai: Row[] | null;          // scope generativeAi, no dimensions
  siteOrigin: string | null; // https://example.com, for "home page"
  appName: string;
};
export function analyse(input: AnalysisInput, meta: Pick<SearchTermsReport, "generatedAt" | "source" | "property" | "window">): SearchTermsReport;
export function expectedCtr(position: number, own: Term[]): number;
export function groupKey(query: string, brandWords: string[]): string;
```

**The decisions the tests pin down:**
- **Minimum impressions** `minImp = max(10, round(20 * days / 90))`. Terms below it don't become ideas, but they stay in `terms`.
- **Expected CTR** at a position:
  - Use the site's own median CTR among non-branded terms whose rounded position is in the same bucket (1, 2, 3, 4–5, 6–10, 11–20), when that bucket has ≥ 5 terms.
  - Otherwise use the defaults `{1: .25, 2: .15, 3: .10, "4-5": .06, "6-10": .03, "11-20": .01}`. Mark them as rough defaults in a comment and in `notes`.
- **almost-there:** position 5–20 and impressions ≥ `minImp`. Score = `impressions * (expectedCtr(3) - ctr)`.
- **shown-not-chosen:** position < 5, impressions ≥ `5 * minImp`, and `ctr < 0.5 * expectedCtr(position)`. Score = `impressions * (expectedCtr(position) - ctr)`. `page` = the top page. `why` says "fix this page's title and description".
- **no-page:** the top page is the site root or `/`, or the top page's path shares no group-key token with the query. Impressions ≥ `minImp`. Score = `impressions`. Skipped when `byQueryPage` is null.
- **rising:** `previous` is given, impressions ≥ `minImp`, and impressions ≥ 2 × `previousImpressions` (a missing previous counts as 0). Score = `impressions - previousImpressions`.
- **groupKey:** lower-case, NFKC, strip punctuation, drop English stop words (a fixed list of about 40 in the file) and brand words, then de-duplicate and sort the tokens.
  - Ideas with the same `kind` and `groupKey` merge into one Idea. `lead` = the member with the most impressions; `terms` = all members by impressions; the numbers are summed (position impression-weighted).
  - A query is in at most one idea, in kind order: shown-not-chosen, almost-there, no-page, rising.
- **Branded**
  - If `branded` has rows, a query is branded when its `BRANDED` impressions are greater than its `NON_BRANDED` ones. `brandMethod: "google"`.
  - Otherwise, a query is branded when it matches any app-name word: `new RegExp(\`\\b${escape(word)}\`, "iu")`, with words of 3 or more letters. `brandMethod: "name-match"`.
- `ideas` is sorted by score, highest first, at most 50.
- `notes` always says that Google hides rare searches for privacy, so the per-term totals add up to less than the site total. Add "No search data yet…" when `byQuery` is empty.

- [ ] **Step 1: Write the failing tests** in `analyse.test.ts`:
  - `empty input`: `ideas` `[]`, `terms` `[]`, and `notes` contains "No search data yet".
  - `almost-there`: position 8, 400 impressions, 2 clicks (90 days) → one idea, kind `almost-there`, lead is the query.
  - `shown-not-chosen`: position 2.1, 1,000 impressions, ctr .02, with default curves → kind `shown-not-chosen`, page = the top page.
  - `no-page when only the home page ranks`: top page `https://example.com/` → `no-page`.
  - `rising`: 100 impressions now and 20 before → `rising`, score 80.
  - `one idea per query, in kind order`.
  - `groupKey merges word order and stop words`: "best budget app for students" and "budget app students best" give the same key.
  - `brand from Google`: `branded` rows mark a query branded; it's absent from `ideas` and present in `branded`. `brandMethod` is "google".
  - `brand fallback escapes`: appName "C++ Notes" doesn't throw and marks "c++ notes login" as branded. appName "🍕 app" doesn't throw.
  - `self-calibrated CTR`: 6 terms at position 1 with ctr .5 → `expectedCtr(1)` = .5.
  - `report parses with searchTermsReportSchema`.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement** `analyse.ts` and `report.ts`.
- [ ] **Step 4: Run.** Expect PASS.
- [ ] **Step 5: Commit:** "Search terms analysis: almost there, shown not chosen, no page, rising".

### Task 3: The CSV export, for owners without Google Cloud

**Files:**
- Create:
  - `tools/chainsaw/src/search-console/csv.ts`
  - `tools/chainsaw/src/search-console/csv.test.ts`
  - fixtures `tools/chainsaw/src/search-console/fixtures/Queries.en.csv`, `Queries.de.csv`, `export.zip`

**Interfaces:**
- Produces: `export function readExport(bytes: Uint8Array, fileName: string): Row[]`.
  - It accepts Search Console's Performance → Export → "Download CSV" zip (it takes `Queries.csv` from it) or a bare `Queries.csv`.
  - Columns are read by position: query, clicks, impressions, CTR, position.
  - `"3.5%"` and `"3,5 %"` both become .035. `"1,234"` and `"1.234"` (thousands) both become 1234.
  - A file with no rows, or without five columns, throws `ExportFileError("not-queries")`.
- Add `fflate` to unzip.

- [ ] **Step 1: Write the failing tests:**
  - `english export`;
  - `german headers and decimal commas`;
  - `zip picks Queries.csv`;
  - `Pages.csv alone is refused` ("That's the Pages table: choose the zip or Queries.csv");
  - `quoted queries with commas`.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement** with `fflate.unzipSync` and a small RFC 4180 line parser. The export is small, so no streaming.
- [ ] **Step 4: Run.** Expect PASS.
- [ ] **Step 5: Commit:** "Search terms from Search Console's CSV export".

### Task 4: `chainsaw search-terms` writes the report

**Files:**
- Create:
  - `tools/chainsaw/src/search-console/run.ts`
  - `tools/chainsaw/src/search-console/markdown.ts`
  - `tools/chainsaw/src/search-console/run.test.ts`
- Modify:
  - `tools/chainsaw/src/cli.ts` (the command)
  - `tools/chainsaw/src/platform-check.ts` (step `search-terms-csv`: `pnpm chainsaw search-terms --csv tools/chainsaw/src/search-console/fixtures/export.zip --out <tmp>`)
  - `docs/PLATFORMS.md`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
```ts
export type SearchTermsOptions = { root: string; days: 28 | 90 | 180; csv?: string; outDir?: string; client?: SearchConsole; today?: Date };
export function searchTerms(options: SearchTermsOptions): Promise<SearchTermsReport>;
export const REPORT_JSON = ".chainsaw/search-terms.json";
export const REPORT_MD = "docs/app/search-terms.md";
export function toMarkdown(report: SearchTermsReport): string;
```

**What `searchTerms` does:**
1. Read the key, then `listSites`, then `chooseProperty(sites, config.domains.site)`.
   - No match → throw `SearchConsoleError("no-access")`. Its message names the email and the Users page link.
2. Make five queries, one after another so the load quota stays low:
   - `[query]`;
   - `[query, page]`;
   - `[query]` for the previous window;
   - `[query, brandedClassification]`;
   - no dimensions with `scope: "generativeAi"`.

   A `SearchConsoleError("other")` on the last two makes them `null`, plus a `notes` line. It doesn't fail the run.
3. Write the JSON and the markdown.
   - The markdown has the "Write about these" sections (one per kind, with plain headings), then the full table grouped by top page, the branded terms, and the notes.
   - It has a header line saying the file is generated by the Assistant's Search terms step, so don't edit it by hand.
4. Print progress lines for the runner log: `Reading Google's data for sc-domain:example.com (1 of 5)…`, and so on. Never print the key.
   - On success it prints `Found N ideas from M search terms`.
   - For a given `--csv`, it skips 1–2 and uses `source: "csv"`, `property: null`, `byQueryPage: null`.

**Dates:** "today" is `today` in `America/Los_Angeles` (use `Intl.DateTimeFormat` with that timeZone). `end` = today minus 3 days; `start` = end minus (days − 1). The previous window is the same length, ending the day before `start`.

- [ ] **Step 1: Write the failing tests**, with a fake `SearchConsole`:
  - `writes json and markdown` (the JSON parses with the schema; the markdown contains "## Write about these");
  - `dates in Pacific time` (`today` 2026-12-12T07:00Z, which is still 11 Dec in Los Angeles → end 2026-12-08);
  - `optional queries failing become notes`;
  - `csv mode needs no key`;
  - `no matching property names the email and the users link`.
- [ ] **Step 2: Run.** Expect FAIL.
- [ ] **Step 3: Implement** it, plus the CLI command `search-terms` with `--days`, `--csv` and `--out`.
- [ ] **Step 4: Run** the tests, then run the platform step's own command: `pnpm chainsaw search-terms --csv tools/chainsaw/src/search-console/fixtures/export.zip --out <scratch dir>`. Expect PASS, then "Found N ideas…" and both files in the scratch dir.
- [ ] **Step 5: Commit:** "chainsaw search-terms: report into docs/app/search-terms.md".

### Task 5: Assistant server: connect, check, run, read

**Files:**
- Modify:
  - `apps/assistant/package.json` (`"@chainsaw/cli": "workspace:*"`)
  - `apps/assistant/shared/api.ts`
  - `apps/assistant/server/app.ts`
  - `apps/assistant/server/parts.ts`
  - `apps/assistant/server/steps.ts` (new step `{ id: "search", title: "Search terms", built: true }` after `ship`; its reasons: no key and no report yet)
- Create:
  - `apps/assistant/server/search-console.ts`
  - `apps/assistant/server/search-console.test.ts`

**Interfaces:**
- Consumes: `saveKey`, `readKey`, `createSearchConsole`, `chooseProperty`, `usersPageUrl`, `searchTermsReportSchema`, `REPORT_JSON`, `readExport` (Tasks 1–4).
- Produces (HTTP, Zod schemas in `apps/assistant/shared/api.ts`):
  - `GET /api/search-console`
    ```ts
    { key: { email: string; projectId: string } | null;
      property: string | null;
      problem: { code: string; message: string; link?: string; linkLabel?: string } | null;
      report: SearchTermsReport | null }
    ```
    It calls `listSites` only when `?check=1`.
  - `PUT /api/search-console/key` with body `{ contents: string }`, at most 20 KB. Returns 200 `{ email, projectId }` or 400 `{ message }`. The message is plain and never includes the contents.
  - `DELETE /api/search-console/key`: forgets the key file.
  - `PUT /api/search-console/csv` with body `{ name: string; base64: string }`, at most 5 MB. It saves to `.chainsaw/search-console-export.<ext>`, then runs the part's `fromCsv` action.
  - Runner part `search`, kind `task`:
    - Action `fetch`, "Get search terms": `pnpm chainsaw search-terms --days <state.searchDays ?? 90>`. `available` = a key exists. `done` notice: "Your search terms are ready below."
    - Action `fromCsv`: `--csv <saved file>`.
  - The server's `createApp` options gain `searchConsole?: ClientOptions` so tests inject a fake fetch and token.

- [ ] **Step 1: Write the failing tests** (supertest, like `api.test.ts`):
  - `saves a valid key and returns only email and project`. The JSON response doesn't contain "PRIVATE KEY", and the file mode is 0600 on POSIX.
  - `rejects an OAuth client file` with "This is a sign-in (OAuth) file, not a service-account key…".
  - `rejects a file over 20 KB`.
  - `check maps no-access to the users page link` (with the email in the message).
  - `check picks sc-domain property`.
  - `returns the saved report`.
  - `the search part is unavailable without a key`.
- [ ] **Step 2: Run** `pnpm --filter @chainsaw/assistant test`. Expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run.** Expect PASS (and `api.test.ts` step counts updated).
- [ ] **Step 5: Commit:** "Assistant: connect Search Console and get search terms".

### Task 6: Assistant **Search terms** step (UI), checked in a browser

**Files:**
- Create:
  - `apps/assistant/src/steps/SearchTerms.tsx`
  - `apps/assistant/e2e/search-terms.spec.ts`
  - `apps/assistant/server/fixtures/search-terms.json`
- Modify:
  - `apps/assistant/src/App.tsx`
  - `apps/assistant/e2e/serve.ts` (a fake `search` part that copies the fixture to `REPORT_JSON`)
  - `docs/ROADMAP.md`
  - `docs/PLATFORMS.md` (manual check: connect a real key)
  - `docs/DEBUGGING.md` (Known gotchas)
  - `docs/app/README.md` (maps `search-terms.md`)

**The screen, top to bottom:**
1. **Connect** (shown until a property is found):
   - *Step 1*: "Make a read-only key in Google Cloud". Two link buttons:
     - Turn on the Search Console API (`https://console.cloud.google.com/apis/library/searchconsole.googleapis.com`);
     - Create a service account (`https://console.cloud.google.com/iam-admin/serviceaccounts/create`).

     Short text: the key tab → Add key → JSON.
   - *Step 2*: the **Choose the key file** button (a file input read in the browser and PUT as text).
   - *Step 3*: shown after a key is saved. "Let it read your site": the email with **Copy** and **Open Search Console users** (`usersPageUrl` or the welcome page), and the text "Add user → paste → Restricted".
   - **Check the connection** button.
   - Problems show as an alert with the link the server gave.
   - "No Google Cloud? **Use a Search Console export**" opens the file picker for the zip.
2. **Get search terms**:
   - a 28 / 90 / 180 days choice;
   - the button (the runner part: spinner, log under "Show details", as in Run);
   - **Forget the key** as a small link.
3. **Write about these**: one card per idea.
   - The kind as a badge ("Almost there", "Shown, not chosen", "No page of its own", "Rising").
   - The lead term, the other terms, impressions, clicks and position.
   - The `why`, and the page as a link.
4. **Every term**: a table (query, clicks, impressions, CTR %, position, page), sortable by column, with a "Show your brand's searches" toggle. Use shadcn `Table` (add it with the shadcn CLI if it's missing).
5. **AI features** line when `ai` isn't null: "In Google's AI features: N clicks from M impressions".
6. Notes at the bottom.

- [ ] **Step 1: Write the failing e2e** in `search-terms.spec.ts`, with fake parts and an injected fake Google:
  - open the step;
  - choose a fixture key file;
  - see the email and the Copy button;
  - press Check the connection and see the property;
  - press Get search terms and see "Almost there" with the fixture's lead term;
  - toggle the brand terms;
  - choose an OAuth-client file and see the plain refusal.
- [ ] **Step 2: Run** `pnpm --filter @chainsaw/assistant test:e2e`. Expect FAIL.
- [ ] **Step 3: Implement** `SearchTerms.tsx`. Keep the polling as in `Run.tsx` (1 s while busy).
- [ ] **Step 4: Run** the e2e. Expect PASS. Then open the real Assistant in a browser and check:
  - every link button opens the right Google page;
  - the CSV path works with the fixture zip;
  - nothing on the page or in the server log contains "PRIVATE KEY".
- [ ] **Step 5: Docs.**
  - Tick the ROADMAP's Search Console item. The drafting item and the Phase 7 verification and sitemap automation stay open.
  - Add the PLATFORMS manual check.
  - Add these Known gotchas:
    - a 403 usually means the `siteUrl` form is wrong (`sc-domain:` vs `https://`) or the service account isn't a user;
    - `brandedClassification` gives zero rows on ineligible properties, not an error;
    - keys are blocked in organizations created on or after 2024-05-03.
- [ ] **Step 6:** Run `pnpm check` and the e2e. Commit: "Search terms step in the Assistant". Push.

### Task 7: Live check against the owner's real Search Console

This is the one thing that needs the owner. Only they can create the key in their Google account, and only they can add its email in Search Console. That's two of Google's own pages, linked from the step.

- [ ] The owner opens the Assistant → **Search terms** and follows steps 1–3 on screen.
- [ ] I press **Check the connection** and **Get search terms** myself and compare the numbers against Search Console's Performance report for the same dates and **Web** type. The total clicks should match, and the per-term totals may be lower (anonymized queries).
- [ ] I record in ADR 0038's Consequences what happened with `brandedClassification` (rows or zero) and `scope: "generativeAi"` on a real property. If either behaves differently from the docs, fix and add a gotcha.

## Not in this plan (stays on the ROADMAP)

- **Phase 7 provisioning:** enable the APIs, verify `sc-domain:` by DNS TXT through the Site Verification API and Cloudflare, submit `wp-sitemap.xml`, and move the key to the secrets manager. These are write scopes and gated DNS changes.
- **Drafting WordPress posts from the ideas:** drafts only.
- Bing Webmaster Tools.
- Search-volume tools for terms the site doesn't rank for yet (paid).
