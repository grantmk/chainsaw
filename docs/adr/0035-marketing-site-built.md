# 0035. Marketing site as built: a block theme and one small plugin, links from chainsaw.config.ts

- **Status:** Accepted (local site); Proposed (production deploy, which comes with Kamal in Phase 6)
- **Date:** 2026-12-11
- **Builds on:** [0021](0021-wordpress-marketing-site.md)

## Context
[0021](0021-wordpress-marketing-site.md) chose WordPress. The site must link to every place the app is available: App Store, Google Play, Mac App Store, Microsoft Store, the Mac and Windows downloads, and the web app. Before launch most store listings don't exist yet. It needs a `/download` page that always offers the newest installer. And it has to be set up for each new app without anyone clicking through WordPress.

## Decision
- **Runs locally in Docker** (`pnpm site:up`): WordPress 6.9 (PHP 8.4) and MariaDB 11.8 under the Compose profile `site`, so `services:up` stays light. It's on this project's `SITE_PORT`, at 127.0.0.1 only. The first run installs WordPress with WP-CLI, activates the theme, names the site and its tagline from `chainsaw.config.ts`, and creates Home, Download, Support, Privacy Policy (draft text) and Terms (draft text). It removes WordPress's sample content. Running it again only adds what's missing. After that, pages are content, edited in WordPress.
- **A block theme** (`apps/site/theme`): templates and parts in HTML, styles in `theme.json`, the brand colour from the config. No page builder.
- **One must-use plugin** (`apps/site/mu-plugins/chainsaw-site.php`, plus a small browser script), which reads `site-config.json`. `pnpm --filter @chainsaw/site config` and `site:up` generate that file from `chainsaw.config.ts`. It provides:
  - `[chainsaw_app_links]`: a button for each destination, in the stores' own wording. Built by `appLinks()` in `@chainsaw/config`, so other clients can reuse it. A store whose listing ID isn't in `chainsaw.config.ts` (`storeIds`) yet shows "Coming soon". Google Play needs no ID. The direct downloads go to `/download`.
  - `[chainsaw_download]`: Mac and Windows sections that read each direct channel's update feed (`downloads.<domain>/updates/<channel>/latest.json`, the same file the app updates from) and link the newest installer. That's the `.dmg` beside the Mac updater file (`mac/<version>/<Name>_<version>_universal.dmg`, the name `chainsaw ship` uploads it under) and the Windows installer from the feed. Until there's a release it says "Not released yet". The R2 bucket must allow the site's origin to read `updates/` (CORS).
  - The footer (copyright, Support, Privacy, Terms), the brand colour, PostHog page views when the server defines `CHAINSAW_POSTHOG_KEY`, and hardening: no XML-RPC, no generator tag, `DISALLOW_FILE_EDIT`.
- **Tests:** Playwright against the local site, on desktop and phone sizes: every destination's link or "Coming soon", the download page with no release and with a release (feeds served by the test), and the footer pages.
- The plugin's browser script is plain JavaScript that WordPress serves as it is, an exception to "TypeScript everywhere" like the PHP itself.

## Alternatives considered
- **Store badges as images:** each store has its own badge artwork and rules, and the official files are downloaded from each store's site. Text buttons work now. Swap them for the official badges once the listings exist.
- **A page builder or a full theme from the directory:** more to update and attack. A block theme gives editors the same block editor.
- **Hard-coding store URLs in page content:** they'd go stale per app. One generated file keeps every app's site right.

## Consequences
- Adding a store listing ID to `chainsaw.config.ts`, then running `pnpm --filter @chainsaw/site config` (or the deploy, later), turns its "Coming soon" into a link.
- Production needs the Kamal deploy, Cloudflare Access on `wp-admin`, 2FA and backups ([0021](0021-wordpress-marketing-site.md), ROADMAP Phase 5/6). The local admin login is admin / admin and listens on 127.0.0.1 only.
- Search terms that bring people to the site, and the articles to write about them: [0036](0036-search-console-keywords.md).
