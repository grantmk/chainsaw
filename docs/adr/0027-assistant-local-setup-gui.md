# 0027. The Assistant: a local web GUI that walks a person from new app to shipped

- **Status:** Accepted (GitHub step added after Details, [0030](0030-each-app-its-own-github-repo.md))
- **Date:** 2026-12-06

## Context

Starting an app from chainsaw means filling in the app identity, opening accounts that take days (D-U-N-S, store verification), storing bootstrap keys, choosing servers, running the stack, provisioning and shipping. `/chainsaw-kickoff` covers this for someone already in a coding agent, but a person starting out needs to see the whole path, fill in facts with validation, and know what's done and what isn't. The users are technical-ish: they can run one command, but aren't experts on every store and platform.

## Decision

Every app built from chainsaw includes the **Assistant** (`apps/assistant`), a local web GUI started with `pnpm assistant`. It runs only on the development machine and is never deployed.

- **Front door, not a second brain.** The Assistant collects facts and choices in forms and writes the same files the agent would (`chainsaw.config.ts`, docs). Thinking work (grilling the idea, the spec, ADRs, provisioning) is handed to the person's own coding agent in an embedded terminal ([0028](0028-assistant-terminals-tmux-wsl.md)). `/chainsaw-kickoff` reads what the Assistant saved.
- **Steps:** Details, Idea, Look, Accounts, Keys, Servers, Run locally, Provision, Ship. Accounts comes early because some take weeks. Unbuilt steps show as "coming next".
- **Done means a check passed** (e.g. Details: the config is valid and has no template placeholders), with a visible "why not done yet". Skipping a check is an explicit choice.
- **Details step:** app name, one-line description (≤80 characters), destinations, organisation identifier (reverse DNS) and primary domain. Slug, scheme, bundle ID, Android package, Windows identity, subdomains and sender are derived and shown as editable previews.
  - Name ≤30 characters when any store is a destination (App Store and Play limits).
  - The bundle ID and Android package carry a "permanent after first release" warning.
  - All errors show inline at once.
- **Destinations:** seven flat checkboxes, stored as `destinations` in `chainsaw.config.ts`. Unticking deletes nothing; tooling and docs respect the list. The marketing site is always included, shown ticked and locked ("hosts your privacy policy, terms and support page"), because every app needs those pages. The admin dashboard is always included.
- **Domain availability** is checked with **RDAP** (the registries' own free protocol, no key). "Register it" links go to registrars named in the Assistant's own config (`apps/assistant/assistant.config.ts`), which may carry the template owner's affiliate IDs, with a disclosure. Cloudflare Registrar is listed at cost. Hosting links belong on the Servers step.
- **Saving** is explicit (**Save & continue**): validate with the same Zod schema as the CLI, write `chainsaw.config.ts` in place with **magicast** (keeps comments and formatting), run Prettier on it, show what changed. No automatic commit. The form reloads from the file, so hand edits show up.
- **Progress** that isn't in the config (the chosen agent, skipped checks) lives in a git-ignored `.chainsaw/assistant.json`.
- **Stack:** Vite + React + shadcn/ui (default look, light and dark). One local Node server (Express 5) serves the API, the UI (Vite in middleware mode) and the terminal WebSocket on one port.
- **Where the server lives:** in `apps/assistant` with its UI, not in `tools/chainsaw` as first sketched. `chainsaw ship`/`setup` then don't depend on Vite or a native terminal module.
- **Security:** a browser page that can write files and run a shell must not be reachable by anything else.
  - It listens on 127.0.0.1 only, with no option to bind elsewhere.
  - A random token is created at each launch and opened in the URL, then exchanged for an `HttpOnly`, `SameSite=Strict` cookie; every request and WebSocket needs it.
  - The `Host` header must be `127.0.0.1`/`localhost` (stops DNS rebinding), and the `Origin` must be the Assistant's own on writes and WebSockets.
  - No CORS. It refuses to run as root unless `--allow-root` is passed.
  - It never sends secrets to the browser.
- **Later:** `npm create chainsaw@latest my-app` (package `create-chainsaw`) downloads the latest tagged release with giget, runs `git init`, adds `upstream`, installs and opens the Assistant. Publishing it to npm needs the owner's go-ahead.

## Alternatives considered

- **Replace `/chainsaw-kickoff` with the GUI**: it would duplicate the agent's reasoning in forms and drift from the skill.
- **A desktop app (Tauri) for the Assistant**: heavy to build and sign for a setup tool that already has Node available.
- **Autosave on every keystroke**: half-typed values would land in a file other tools read; explicit save validates first.
- **A separate Assistant state file that generates the config at the end**: two sources of truth.
- **Server in `tools/chainsaw`**: drags Vite and node-pty (a native module) into the CLI every `chainsaw ship` runs.

## Consequences

- One more app in the monorepo, linted and type-checked like the rest. It isn't built into anything shipped.
- `chainsaw.config.ts` gains `description` and `destinations`; the app-config schema enforces the name limit, so the CLI and the Assistant agree.
- The Assistant's own config (affiliate IDs) is the template owner's; forks swap theirs in.
- A local server with a shell is a sensitive surface: any change to its security checks needs tests (`apps/assistant/server/*.test.ts`).
