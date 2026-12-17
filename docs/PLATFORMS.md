# Platforms: does everything work on macOS, Windows and Linux?

Development runs on the owner's machine, which may be a Mac, a Windows PC (natively in PowerShell, [ADR 0029](adr/0029-native-windows-powershell-psmux.md)) or Linux. This page is the record of what has been checked on each, and how to check it again.

There's no CI server ([ADR 0017](adr/0017-local-dev-and-builds-public-staging-prod.md)), so each platform is checked by running one command on a machine of that kind:

```sh
pnpm chainsaw platform-check
```

It runs the sequence below in a throwaway worktree of `HEAD` with its own `.env`, port block and Docker project, so your checkout, its `.env` and its database are untouched. It then writes that machine's row into [Results](#results); commit it. Expect 10–20 minutes, mostly the install and the tests. `--keep` keeps the worktree for debugging; `--no-record` skips writing the row.

**When to run it:** after changing anything in the [sequence](#the-sequence) (tooling, dev scripts, native dependencies, the Assistant), before tagging a release of the template, and on every platform after a Node, pnpm, Docker or Expo upgrade.

**When you add something to the framework,** add it here in the same change: a step in `PLATFORM_STEPS` (`tools/chainsaw/src/platform-check.ts`) and its row below when it can be automated, else a [manual check](#manual-checks). A test fails if the two lists drift apart.

## Platforms

| Platform | Status | Setup |
| --- | --- | --- |
| macOS arm64 (Apple silicon) | Supported | Node (`nvm` or `brew install node@22`), `corepack enable`, Docker Desktop, `brew install tmux gh` |
| Windows x64 | Supported (PowerShell 7 or Windows PowerShell 5.1) | Node (`winget install OpenJS.NodeJS.LTS`), `corepack enable`, Docker Desktop, `winget install psmux`, `winget install GitHub.cli`, Git for Windows |
| Linux x64 (Ubuntu LTS) | Supported | Node (`nvm`), `corepack enable`, Docker Engine (your user in the `docker` group), `sudo apt install tmux gh` |
| macOS x64, Windows arm64, Linux arm64 | Best effort | As above; node-pty ships prebuilt binaries for each |

All platforms also need a Chromium for the browser tests: the check runs `playwright install chromium` unless `PLAYWRIGHT_CHROMIUM_PATH` points at one.

## The sequence

Automated by `chainsaw platform-check`, in this order. A failure skips the rest, then `cleanup` still runs.

| # | Step | What it proves |
| --- | --- | --- |
| 1 | `tools` | Node ≥ 22.13, pnpm, git and a running Docker are there; tmux (psmux on Windows) and the GitHub CLI (`gh`) are warnings if missing |
| 2 | `worktree` | A clean checkout of `HEAD` works (warns that uncommitted changes aren't included) |
| 3 | `install` | `pnpm install --frozen-lockfile` works, including native modules (node-pty) and allowed install scripts |
| 4 | `format` | Prettier sees the same files the same way (line endings: `.gitattributes`) |
| 5 | `check` | Lint, typecheck, unit and integration tests (Testcontainers Postgres, real tmux/psmux sessions), with the Turborepo cache off |
| 6 | `bootstrap` | `pnpm bootstrap`: `.env` with a fresh secret and its own port block, Postgres + Mailpit in Docker, migrations, seed, agent skills |
| 7 | `ports` | The new project's ports don't overlap any other chainsaw project on the machine |
| 8 | `skills` | `.claude/skills` holds the skills and every link resolves (symlinks on Windows) |
| 9 | `doctor` | `chainsaw doctor` runs (template placeholders are expected) |
| 10 | `search-terms` | `chainsaw search-terms` turns a sample Search Console export into the report (`docs/app/search-terms.md` and `.chainsaw/search-terms.json`) without a Google key |
| 11 | `keychain` | `chainsaw keys keychain-test` writes, reads and deletes a throwaway entry in the OS keychain (Keychain, Credential Manager, Secret Service) through `@napi-rs/keyring`, where the Assistant keeps this computer's age key. On a computer with no keychain (headless Linux), this shows a warning rather than a failure, because the key then goes in an owner-only file |
| 12 | `api` | The API and the worker start from `.env`; `/health` answers on the project's port |
| 13 | `web-e2e` | The web export, served on the project's Metro port, signs in with a code emailed through Mailpit, opens the debug menu and signs out (Playwright against the real API) |
| 14 | `admin-e2e` | The admin dashboard (Vite on the project's admin port) signs an admin in with an emailed code, turns a non-admin away, bans and unbans a user and finds it in the audit log, looks up an error code, and views the app as a user (Playwright against the real API) |
| 15 | `site-e2e` | `pnpm site:up` starts WordPress + MariaDB (Compose profile `site`) on the project's site port, installs it with the theme and pages; the site shows a link or "Coming soon" for every destination, the download page works with and without a release, and the footer pages open (Playwright, desktop and phone sizes) |
| 16 | `desktop` | A debug Tauri build of this machine's direct channel, against the project's API. On Windows, Playwright drives the app's own window (WebView2): sign in with an emailed code, stay signed in across a reload, sign out. On macOS it's built only, and checked by hand (manual check 10) |
| 17 | `metro` | `pnpm dev`'s Expo launcher starts Metro on the project's port |
| 18 | `assistant` | The Assistant's browser test: Details derive, validate and save; the Idea hand-off types into a real tmux/psmux terminal |
| 19 | `cleanup` | Stops every process (process groups on macOS/Linux, `taskkill /T` on Windows), removes the Docker containers and volumes, the worktree and its port registration |

## Manual checks

What a script can't judge: run these on each platform after the automated check passes, and note the result in [Results](#results).

1. **Assistant opens:** `pnpm assistant` opens the browser on the printed link; a second tab without the link is refused.
2. **Terminals survive:** open a terminal in the Assistant and run something long (`ping localhost`, or `ping -t localhost` on Windows). Close the tab and reopen it: still running. Stop the Assistant with Ctrl+C and start it again: still running.
3. **Attach from your own terminal:** **Copy attach command** works in your own terminal (PowerShell on Windows) in the same folder, and shows the same session.
4. **Hand-off:** **Hand to agent** on the Idea step types the agent command with the prompt quoted for that shell, without pressing Enter; pressing Enter starts the agent.
5. **Inside tmux/psmux:** `pnpm assistant` started from inside a tmux (psmux) session still shows its terminals.
6. **Two projects at once:** copy the repo to a second folder, `pnpm bootstrap` and `pnpm dev` in both; both APIs, Expo servers and Mailpits work side by side.
7. **GitHub step:** in a fresh copy of the template, the GitHub step signs in through a terminal (`gh auth login`), creates a private repo (use a throwaway name), pushes, and shows the template as `upstream` (`git remote -v`). Delete the throwaway repo afterwards (`gh repo delete <owner>/<name>`).
8. **Template update:** clone chainsaw into two folders, `template` and `app`. In `app`: `git remote rename origin upstream`, then `git remote set-url upstream <path to template>`. Commit a one-line change to `docs/STACK.md` in `template`, then run `pnpm chainsaw update` in `app`: it merges, installs, passes `pnpm check` and commits. Repeat with a different change to the same line committed in `app` first: it stops on the conflict and names `docs/STACK.md` as template-owned.
9. **On your phone** ([0044](adr/0044-development-copy-on-a-phone.md)): in the Run on this computer step, the **On your phone** card. Without Android Studio, press **Install Android Studio**, open it once and press Next until it finishes; the card then asks for the phone. Plug in an Android phone with USB debugging on and tap Allow on it: the card names the phone. Press **Install on your Android phone**: the app (Dev) opens on the phone (on Windows the first press also fetches Android's command-line tools and CMake 3.31.6, and the first build takes up to half an hour); sign in with a code from the test mailbox, then change a line of text in `apps/app` and see it change on the phone. Press **Open over Wi-Fi** (phone on the same Wi-Fi) and sign in again. With the app's domain on Cloudflare and the Cloudflare key saved, press **Open through the tunnel**: **Tunnel to this computer** says Running at `https://dev.<domain>`, the app opens on the phone through it; turn the phone's Wi-Fi off (mobile data) and it still loads. Press **Close the tunnel**. iPhone: not built yet (needs a Mac).
10. **Desktop app by hand:** in the Assistant's Run on this computer step, press **Build the installer**, then **Show the installer**; install it, open it, sign in with a code from Mailpit, quit and reopen (still signed in, same window size and place), sign out. Its menus are the platform's usual ones.
11. **Marketing site by hand:** in the Run on this computer step, press **Start** on the marketing website, then **Open the website**, and look at the home and download pages on a phone-sized window; **Edit the website** (admin / admin) and change the home page.
12. **Run on this computer:** every card's buttons work: Start shows what it's doing and ends Running, the Open links open the right page, Stop ends Stopped, and stopping the Assistant (Ctrl+C) stops what it started.
13. **Search terms against a real site:** in the Search terms step, follow steps 1–3 with a real Google Cloud project and a Search Console property you own; **Check the connection** says Connected; **Get search terms** finishes, and its total clicks match Search Console's Performance report (Web, same dates). Then **Forget the key**.
14. **Keys against real accounts:** on the Keys step, press **Make this computer's key**: the recovery key appears, and the entry `chainsaw` / `age-key` is in the keychain (Keychain Access, Credential Manager, or Seahorse). Save it in a password manager and press **I've saved it somewhere safe**. Save each key you have: each says **Works**, and `~/.chainsaw/keys/<slug>.age` opens with `age -d -i <file holding the recovery key>` and with nothing else. Press **Check all keys**: the same. **Where your keys are kept** lists the synced folders this computer has (Dropbox, OneDrive, iCloud Drive, Google Drive): press one, and the file moves into its `chainsaw` folder and still says **Works**. In a second copy of the same app, the keys are already there; a different app (another slug) is already **Ready** and asks for every key again, and the Details step refuses the first app's slug. On another computer signed in to the same sync service, press **Restore** with the recovery key and choose the same synced folder: every saved key shows as saved. Save a key on both computers while one is offline: the conflicted copy shows on the Keys step, and **Keep the other** keeps it.
15. **Provision against real accounts** ([0047](adr/0047-provision-step-ensure-steps.md); spends a few euros or dollars, so use a throwaway domain and delete the server afterwards): with the Cloudflare and server keys saved and a server chosen, press **Check** on the Provision step (nothing changes), then **Set up**. The domain appears on Cloudflare and the page shows its two nameservers; the deploy key and firewall appear on the provider's page. The server waits for **Yes, go ahead**, whose price matches the Servers step's. After changing the nameservers and pressing **Set up** again, `server.<domain>` resolves to the server, and **Server set up** says Docker. `ssh -i <deploy key> deploy@server.<domain>` works (the key from the keys file), `ssh root@…` is refused. Press **Set up** once more: **Just now** lists nothing. Delete the server, firewall and key on the provider's page afterwards.

## Results

Written by `chainsaw platform-check` (one row per platform, newest run wins). Manual checks go in the last column by hand.

<!-- platform-results:start -->
| Platform | Result | Commit | Date | OS | Node, pnpm | Terminals | Manual checks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Linux x64 | ✅ passed | `8caba33f` | 2026-12-07 | Ubuntu 24.04.5 LTS | Node 22.23.5, pnpm 10.28.0 | tmux | Not run (headless cloud container) |
| Windows x64 | ✅ passed | `b323eb6d` | 2026-12-11 | Windows 11 Pro | Node 24.14.1, pnpm 10.28.0 | psmux | 1–8 ok (6 after fixing the port race, `a90e5e1`; 7 with `gh` already signed in, so its sign-in terminal wasn't shown); 9 skipped (no Android SDK on this PC; mobile is checked on the Mac) |
<!-- platform-results:end -->

## Not covered yet

These aren't built yet ([ROADMAP.md](ROADMAP.md)). Each adds its steps here when it is:

- Desktop: macOS signing and notarization, Windows signing, the updater and its feeds, store packages.
- iOS and Android release builds and store uploads from `chainsaw ship`.
- The marketing site in production (Kamal); the Search Console report against a real property (manual check 13, it needs your Google key).
- Provisioning (`tools/chainsaw` provisioning steps against real accounts: never in this check).
