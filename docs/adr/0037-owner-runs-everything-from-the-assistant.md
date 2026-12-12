# 0037. The owner runs everything from the Assistant: buttons, not commands

- **Status:** Accepted
- **Date:** 2026-12-12
- **Builds on:** [0027](0027-assistant-local-setup-gui.md) (the Assistant)

## Context
The admin dashboard, the desktop app and the marketing site arrived with instructions to type commands: `pnpm bootstrap`, `pnpm dev`, `pnpm site:up`, `pnpm --filter @chainsaw/desktop build`, `pnpm check`. The owner shouldn't have to know any of them. They want to press a button, see what's happening, and open what they need, while chainsaw does the work in the background. The Assistant is already the web page they use.

## Decision
**Everything the owner runs is a button in the Assistant. Commands are for agents, CI and the scripts behind the buttons.**

- The **Run on this computer** step (`apps/assistant/server/parts.ts`) shows a card for each part. Each card has Start/Stop buttons, an Open link for each page it serves (with how to sign in), what it's doing now in words, a plain-language error when something fails, and the full output behind "Show details".
  - **Database and test mailbox.** The first Start sets up this computer: `.env`, ports, sample data. Also: Reset sample data.
  - **App, server and admin.** Open the app; open the admin.
  - **Marketing website.** Open it; edit it in WordPress.
  - **Desktop app.** Open the desktop app, build the installer, show the installer.
  - **Checks.** Check everything; what still needs doing; check this computer.
  - **chainsaw updates.** Get chainsaw updates.
- A button that needs another part (the admin needs the database; the desktop window needs the app) starts that part first.
- The work runs as child processes of the Assistant (`server/run.ts`), and the page polls for progress. Stopping the Assistant stops what it started. A part started some other way shows as running, but the Assistant won't stop it.
- Whether a part is running is decided from the outside (its port answers), never from a button having been pressed. The step is done when the app's server answers.
- Fixes a person would otherwise do by hand go into the scripts. For example, the desktop build finds a Visual Studio with the C++ tools by itself.
- What can't be a button is said on the card in words, with what to do. Today that's installing Docker or Rust.
- **Future work follows the same rule:** shipping, provisioning, the Search Console report ([0036](0036-search-console-keywords.md)) and later steps arrive as Assistant steps with buttons, built on the same runner. Approval gates are buttons that ask first.

## Alternatives considered
- **Terminals in the Assistant running the commands:** that only moves the typing into the browser. Terminals stay for the coding agent.
- **A desktop launcher app:** it would be another thing to build and sign. The Assistant already runs locally with a shell's rights and a token.

## Consequences
- `pnpm assistant` (or `npm create chainsaw`, planned) is the one thing the owner starts. The README says so, and lists commands under "for agents and CI".
- Docs that tell the owner what to do name the button (PLATFORMS.md manual checks, reports to the owner). CLAUDE.md has the rule for agents.
- The runner and the page are tested with stand-in processes (`server/run.test.ts`, `e2e/run.spec.ts`). The real parts are exercised by `platform-check`'s own steps.
