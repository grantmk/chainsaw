---
name: chainsaw-kickoff
description: Start a new app from the chainsaw template, from idea to a running, documented project.
disable-model-invocation: true
---

# Kick off a new app

This is the first step for every app built from chainsaw. Each step ends on its **done when**; do not start the next step until it holds. Ask the owner rather than guess: their answers are the input to everything after.

The owner may have started in the Assistant (`pnpm assistant`), which saves name, description, destinations and the derived identifiers to `chainsaw.config.ts` before handing you this skill. Read that file first and treat its non-template values as answers already given; don't ask for them again.

## 0. Give the app its own repository

Skip this if the Assistant's GitHub step is done. Otherwise check `git remote -v`: the app needs its own GitHub repo as `origin`, and `origin` is often still the chainsaw template (`docs/adr/0030-each-app-its-own-github-repo.md`).

1. `gh auth status`; if signed out, ask the owner to run `gh auth login` themselves (it opens their browser).
2. Ask the owner which account or organisation owns it, and confirm the name (default: `slug` from `chainsaw.config.ts`) and that it's private.
3. If `origin` is the template: `git remote rename origin upstream` (or `git remote remove origin` when `upstream` exists). If `origin` is anything else, stop and ask.
4. `gh repo create <owner>/<name> --private --source . --remote origin --push` (drop `--push` if there are no commits yet).

**Done when** `origin` is the app's own GitHub repo and the template, if it was `origin`, is `upstream`.

## 1. Grill the idea

Run `/grill-with-docs` on the owner's description of the app. Cover who uses it, the core loop, what makes it different, what is explicitly out of scope, its destinations (`destinations` in `chainsaw.config.ts`; see `GLOSSARY.md`), and any data it must keep private.

**Done when** the owner agrees the summary is right, and every term they use is in `docs/app/GLOSSARY.md`.

## 2. Write the spec

Run `/to-spec` and save the result as `docs/SPEC.md`. Then `/to-tickets` to break it into GitHub issues, smallest useful slice first.

**Done when** `docs/SPEC.md` exists, the owner has approved it, and the first three tickets are small enough to ship in a day each.

## 3. Record the decisions

For every choice that departs from chainsaw's defaults (`docs/STACK.md`), write an ADR in `docs/app/adr/` with `/domain-modeling` and list the departure in `docs/app/STACK.md`. Unchanged defaults need no ADR. chainsaw's own docs (`docs/STACK.md`, `docs/adr/`, `GLOSSARY.md`) stay as they are (chainsaw ADR 0031).

**Done when** each departure has an ADR in `docs/app/adr/` and a row in `docs/app/STACK.md`.

## 4. Set the identity

Edit `chainsaw.config.ts`: name, description, destinations, slug, scheme, bundle IDs, domains, email sender, brand colours, and `posthogRegion` (ask the owner: US or EU, by where users are). If the Assistant's Details step is done, only brand colours, `posthogRegion` and `servers` are left.

**Done when** `pnpm chainsaw doctor` reports nothing left to fix and `pnpm check` passes.

## 5. Install the agent skills

`pnpm skills:sync` downloads the skills pinned in `package.json` (`"skills"`), links them for every agent, and writes `skills-lock.json`. Commit the lock file; the downloaded files stay git-ignored. See `docs/SKILLS.md`.

**Done when** `skills-lock.json` is committed and `/tdd`, `/diagnosing-bugs` and `/expo-router` are available.

## 6. Run it locally

`pnpm bootstrap`, then `pnpm dev`. Sign in as `admin@example.com` with the code from Mailpit (http://localhost:8025).

**Done when** sign-in works end to end and `pnpm check` is green.

## 7. Provision

The owner presses **Set up** on the Assistant's Provision step; without the Assistant, run `pnpm chainsaw provision` (check only), then `--apply`. Never pass `--approve` without the owner's yes to the exact question the plan printed: those steps cost money or change a live domain. For what the steps don't cover yet, follow `docs/PROVISIONING.md` with the owner's bootstrap keys: everything an API allows, then the human-only checklist with drafted answers. Use `/wizard` for any step only the owner can perform.

**Done when** staging is reachable and every remaining human step is listed for the owner.

## 8. Build

Take the first ticket. Every feature follows `/chainsaw-feature`; every bug starts with a failing test (`/tdd`, `/diagnosing-bugs`); nothing is done until `/verification-before-completion` passes; ship with `pnpm chainsaw ship`.

## 9. Store screenshots

Before the first store submission: take screenshots of the app's main screens with Maestro or Playwright on the simulator, emulator and web build, then put each in a device frame at the store's exact size with `pnpm chainsaw frame <png...> --size <size> --caption "<one short line>"`. Sizes: `app-store-iphone`, `app-store-ipad` (only if the app runs on iPad), `play-phone`, `mac-app-store`, for the app's `destinations`. The frame is the newest one `react-mockframe` draws, on the brand colour (see `docs/PUBLISHING.md`, ADR 0046). Write captions in the owner's words from `docs/SPEC.md`, and show the owner the results.

**Done when** every store in `destinations` has its framed screenshots in `store/screenshots/` and the owner has seen them.
