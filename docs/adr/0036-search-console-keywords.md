# 0036. Google Search Console: the search terms that bring people to the site, as an article list

- **Status:** Accepted (connection and report); Proposed (drafting articles)
- **Date:** 2026-12-11

## Context
The marketing site ([0021](0021-wordpress-marketing-site.md), [0035](0035-marketing-site-built.md)) should grow through articles people actually search for. Google Search Console knows which searches show the site, how often (impressions), how often people click, and where it ranks. The owner wants that as a list of keywords and phrases to write articles about, without logging in to Search Console each time.

Search Console has a public API that answers this:
- **Search Analytics** (`searchanalytics.query`): clicks, impressions, CTR and average position per query, page, country, device or date; about 16 months of history, 2–3 days behind; up to 25,000 rows a request.
- **Sitemaps** (`sitemaps.submit`): tells Google about WordPress's own sitemap (`/wp-sitemap.xml`).
- **Site Verification API**: verifies a **Domain property** (`sc-domain:<domain>`) with a DNS TXT record, and sets its owners. We already write DNS records in Cloudflare, so verification is automatic.

A Google Cloud **service account** can be a verified owner, or a user added in Search Console's settings, and read with the `webmasters.readonly` scope.

## Decision
**Connect through the API, set up by provisioning, with a manual path when there's no Google Cloud key.**

Setup (a `tools/chainsaw` provisioning step, Phase 7):
1. In the Google Cloud project behind the Google bootstrap key (the one Play already uses), enable the Search Console API and the Site Verification API. If the key can't enable APIs, this is a 🧍 step: the agent gives the two links and checks they're on.
2. Create a service account `search-console-reader`, or reuse the Google service account.
3. Ask the Site Verification API for a DNS token for the site's domain, write the TXT record in Cloudflare, and verify. The service account becomes an owner of `sc-domain:<domain>`. Add the owner's own Google account as an owner too, so the property shows up in their Search Console.
4. Submit `https://<domain>/wp-sitemap.xml`.
5. Store the reader's key in the secrets manager as `GOOGLE_SEARCH_CONSOLE_KEY` (read-only scope at run time).

Manual path, the same result: the owner adds a Domain property in Search Console. The agent writes the verification TXT record. The owner then adds the service account's email under *Settings → Users and permissions* (Restricted is enough). With no Google Cloud at all, the report also reads a CSV export of Search Console's Performance → Queries table.

**The report:** `pnpm chainsaw search-terms [--days 90]` writes `docs/app/search-terms.md` (the app's own doc). It lists every query with clicks, impressions, CTR and average position, grouped by the page Google showed. Above that is a ranked **"Write about these"** list:
- **Almost there:** average position 5–20 with real impressions. An article focused on the term, or a better page, can reach the top results.
- **Shown, not chosen:** many impressions and a CTR well below what the position should get. The title and description need work.
- **No page of its own:** queries answered only by the home page or an unrelated page. A dedicated article.

Each idea names the term, the numbers behind it, and the page to improve or the article to write. Terms in the app's own name are kept apart, because they're navigation, not topics.

**Drafting (proposed):** from the list, an agent drafts WordPress posts through the REST API with an application password, **as drafts only**. A person edits and publishes; nothing is published by an agent.

## Alternatives considered
- **Site Kit by Google (WordPress plugin):** shows Search Console inside `wp-admin`. It's for people browsing a dashboard, not an agent building a list. It also adds a heavy plugin to a site we keep minimal, and needs its own Google sign-in per site. It stays a choice for an owner who wants it.
- **Paid SEO tools (Ahrefs, Semrush, DataForSEO):** they estimate search volume for terms the site doesn't rank for yet, which Search Console can't. That's useful later for planning new topics, but it costs money and is a guess. Search Console is free and is Google's own data about this site.
- **Looker Studio / BigQuery bulk export:** for large sites. The API's 25,000 rows a day covers a new app's site many times over.

## Consequences
- The first weeks show little: Google needs time to index a new site, and the data lags 2–3 days.
- Search Console hides rare queries for privacy, so the totals per query add up to less than the site total. The report says so.
- Bing Webmaster Tools has a similar API (keyword data from Bing and DuckDuckGo); add it the same way if Bing traffic matters.
- New key: `GOOGLE_SEARCH_CONSOLE_KEY` (read-only). New provisioning steps in `docs/PROVISIONING.md`. ROADMAP lists the work.
