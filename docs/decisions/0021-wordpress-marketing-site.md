# 0021. Marketing site: WordPress instead of Astro

- **Status:** Accepted (WordPress) · Proposed (how it runs)
- **Date:** 2026-12-02
- **Supersedes:** the Astro marketing site in [0002](0002-app-client-expo-plus-tauri.md)

## Context
The owner wants the marketing site on WordPress: a browser editor anyone can use, plus the plugin ecosystem (SEO, forms). Astro was code-first, so every edit needed a developer or an agent.

## Decision
- **WordPress** (GPL, open source) serves the marketing site at `<domain>`: landing pages, blog, privacy policy, terms, support and the `/download` page.
- **Runs on the public server** deployed with Kamal (WordPress + MariaDB), behind kamal-proxy like everything else ([0022](0022-kamal-deploys.md)).
- **Content is edited live in production**, like any normal WordPress site. WordPress drafts and previews cover review. The marketing site holds no customer data, so it doesn't use the development → staging → production content flow.
- **Theme, plugins and configuration live in the repo** and ship through `chainsaw ship` like code. A local WordPress (Docker) is used for theme/plugin work.
- **Hardening:**
  - `wp-admin` behind Cloudflare Access, plus WordPress 2FA
  - automatic core and security updates
  - as few plugins as possible, all listed in the repo
  - file editing disabled in the admin (`DISALLOW_FILE_EDIT`)
  - page caching via Cloudflare
- **Backups:** the MariaDB database and the uploads folder join the nightly backup to R2.
- **`/download` page:** a small script on the page reads the desktop update feeds (`updates/*-direct/latest.json`) to show the current version and links. A code snippet, not a plugin.
- **Analytics:** PostHog's JS snippet, via the official PostHog WordPress plugin or a theme include.

## Alternatives considered
- **Astro:** faster, nothing to attack, TypeScript. Rejected because the owner wants WordPress's editor and plugins.
- **WordPress as headless editor + Astro front end:** a static public site, but two systems to run. Not worth it for a marketing site.

## Consequences
- PHP + MariaDB join the stack: the one non-TypeScript part (the theme is PHP/blocks).
- Ongoing upkeep: core, theme and plugin updates. A public WordPress is a common attack target, hence the hardening above.
- Marketing edits no longer need a deploy.
