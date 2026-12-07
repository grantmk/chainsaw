# 0028. Assistant terminals: xterm.js + node-pty, kept alive by tmux; Windows through WSL2

- **Status:** Accepted (Windows part superseded by [0029](0029-native-windows-powershell-psmux.md))
- **Date:** 2026-12-06

## Context

The Assistant hands work to the person's coding agent ([0027](0027-assistant-local-setup-gui.md)). Copying a prompt into another window works with any agent but loses the flow. Embedding an agent through an SDK would need API keys, cost money and mean building a chat UI. The person usually already has `claude`, `codex`, `cursor-agent` or `gemini` installed and logged in. Agents and dev servers run for a long time and must not die when a browser tab closes or the Assistant restarts. The person wants several terminals at once.

## Decision

- **Embedded terminals:** the same pieces VS Code uses, all MIT:
  - **xterm.js** (`@xterm/xterm`) draws the terminal in the page.
  - **node-pty** runs a real pseudo-terminal on the machine.
  - **ws** joins the two.
- **Persistence with tmux:** every terminal tab is a tmux session.
  - **Separate tmux server:** sessions run on their own tmux server (`tmux -L chainsaw`) with the Assistant's small config (`apps/assistant/tmux.conf`: mouse on, long scrollback, status bar off). They never mix with the person's own tmux sessions or config.
  - **Naming:** sessions are named `chainsaw-<folder>-<id>`, where `<folder>` is the repo folder's name plus a short hash of its path. Renaming the app doesn't orphan them, and two checkouts don't share them.
  - **Labels:** a tab's label (default: the step that opened it, renameable) is a tmux session option.
  - **No copy of state:** the tab list is read from tmux every time (`list-sessions`), so the Assistant keeps no copy of it to drift.
  - **Closing vs ending:** closing a tab or the browser only detaches; **End session** kills it, with a confirmation if something is still running. There's no hard limit on tabs; a warning shows at eight.
  - **Joining from outside:** **Copy attach command** gives `tmux -L chainsaw attach -t <name>` for joining from the person's own terminal in the same folder.
  - **Reboots:** surviving a reboot is out of scope. Agents resume with their own `--continue` in the same folder.
- **Hand-off:** each step's **Hand to agent** opens a new tab (or uses one the person picks) and types the agent command with `tmux send-keys -l`. **It never presses Enter**: the person reads the command first. The installed agents are detected on `PATH`; the person picks one (Claude Code by default) and the choice is remembered. A **Copy** button remains for agents run elsewhere. The Provision step always opens its own tab, because a session holding bootstrap keys does only provisioning.
- **When tmux is missing:** show the install command (`brew install tmux`, `sudo apt install tmux`) and never install it for the person. Until then, fall back to plain shells that live as long as the Assistant does, under a warning ("this terminal stops when the Assistant stops").
- **Windows runs chainsaw inside WSL2.** The repo, Node, pnpm, Docker (Desktop's WSL2 backend), the Assistant and tmux all run in Linux. The Windows browser reaches the Assistant on `localhost` through WSL2's port forwarding. Native Windows is not a supported development OS. The tmux code sits behind a small `Multiplexer` interface, so a native Windows implementation can be added later without touching the UI.

## Alternatives considered

- **Copy-a-prompt only**: works everywhere but breaks the flow and can't watch output. It stays as the fallback.
- **An embedded chat pane on the Claude Agent SDK**: needs API keys and pays per token on top of the person's subscription, ties chainsaw to one vendor, and is a chat UI to build and maintain.
- **Keeping ptys alive inside the Assistant process**: sessions would die whenever the Assistant restarts, and couldn't be joined from another terminal. tmux already solves this.
- **The person's default tmux server**: our sessions would load their config (prefix keys, status bars, plugins) and clutter their `tmux ls`.
- **Native Windows with psmux** (a young Rust tmux clone): supporting both it and WSL doubles the terminal code paths to test. And chainsaw's development already assumes a Unix-like shell (Docker, Kamal, shell scripts in the skills). Revisit if native Windows development becomes a goal; the `Multiplexer` interface is the seam.
- **Both Windows routes at once**: same cost as above for no gain while WSL2 works.

## Consequences

- node-pty is a native module: `pnpm install` compiles it or uses its prebuilt binary, and it's listed in `onlyBuiltDependencies`.
- tmux is a soft requirement of the Assistant (not of the apps); `chainsaw doctor` reports it.
- Windows users install WSL2 first. The docs for getting started say so, and Windows desktop builds (Tauri, MSIX signing), which need Windows tools, are handled when Phase 4 is designed.
- Every terminal runs as the person, in the repo folder. The security checks in 0027 are what keep it private.
