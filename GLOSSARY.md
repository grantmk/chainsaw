# Glossary

The words chainsaw uses, so code, docs, tests and agents mean the same thing. Use these terms; don't invent synonyms.

| Term | Meaning | Not to be confused with |
| --- | --- | --- |
| **Assistant** | The local web GUI in `apps/assistant` that walks a person from "new app" to "shipped", one step at a time. It runs only on the development machine and is never deployed ([0027](docs/adr/0027-assistant-local-setup-gui.md)). | The coding **agent** (Claude Code, Codex, …), which the Assistant hands thinking work to. |
| **Agent** | A coding agent CLI (Claude Code, Codex, Cursor Agent, Gemini CLI) that does the reasoning work: grilling the idea, writing the spec, provisioning. | The Assistant. |
| **Step** | One page in the Assistant's navigation: Details, GitHub, Idea, Look, Accounts, Keys, Servers, Run locally, Provision, Ship. | |
| **Check** | The test that decides whether a step is done (e.g. Details is done when `chainsaw.config.ts` is valid and has no template placeholders). A step is never "done" because someone clicked a button. | |
| **Destination** | A place people get the app: iOS App Store, Google Play, Mac App Store, Mac direct download, Microsoft Store, Windows direct download, web app. Chosen on the Details step and stored as `destinations` in `chainsaw.config.ts`. The marketing site and admin dashboard are always included, so they aren't destinations. | **Channel**; Kamal's *destinations* (`-d staging`, `-d production`), which are deploy environments. |
| **Channel** | The build-level identifier baked into each binary (`DISTRIBUTION_CHANNEL`, e.g. `web`), used for telemetry and update feeds. One destination can have several channels over time. | **Destination**. |
| **Terminal session** | A shell in the Assistant's terminal panel, backed by a tmux session (psmux on Windows) named `chainsaw-<folder>-<id>` on the Assistant's own `chainsaw` server, so it keeps running when the browser or the Assistant closes ([0028](docs/adr/0028-assistant-terminals-tmux-wsl.md), [0029](docs/adr/0029-native-windows-powershell-psmux.md)). | |
| **App repository** | The app's own GitHub repository, the `origin` remote of its folder; made on the GitHub step ([0030](docs/adr/0030-each-app-its-own-github-repo.md)). | **Upstream**. |
| **Upstream** | The `upstream` remote: the chainsaw template the app was copied from, kept so template updates can be merged in. | The app repository (`origin`). |
| **Template-owned** | A path in an app that belongs to chainsaw: every file the template ships, except the app-owned and shared lists in `packages/config/src/template.ts`. A template update replaces it ([0031](docs/adr/0031-copied-template-with-ownership-split.md)). | **App-owned**. |
| **App-owned** | A path in an app that template updates never touch: `chainsaw.config.ts`, `docs/app/`, the app's migrations, each feature's own files. | **Template-owned**; *shared* paths (manifests, lock file, registration lists), which both edit. |
| **Local patch** | An app's change to a template-owned path. `chainsaw doctor` lists them; each is sent to chainsaw or kept knowingly, since it can conflict on every update. | A fix made in chainsaw and pulled in. |
| **Hand-off** | The Assistant typing an agent command into a terminal session (without pressing Enter) so the person reviews it and starts the agent. | |
| **Bootstrap keys** | The owner's high-privilege service keys the agent provisions from ([PROVISIONING.md](docs/PROVISIONING.md)). | Runtime secrets the apps use. |
| **App identity** | Every name and ID that differs between apps (`chainsaw.config.ts`): name, description, destinations, bundle IDs, domains, sender. | |
