# 0029. Native Windows development in PowerShell, with psmux for the Assistant's terminals

- **Status:** Accepted
- **Date:** 2026-12-07
- **Supersedes:** the Windows part of [0028](0028-assistant-terminals-tmux-wsl.md) ("Windows runs chainsaw inside WSL2"), and "Windows (via WSL2)" in [0019](0019-immediate-promotion-any-dev-os-any-server.md) §2

## Context

0028 sent Windows developers into WSL2 so the Assistant's terminals could use tmux, and rejected psmux because supporting two Windows routes doubles the terminal paths to test. The owner wants Windows development to run natively in PowerShell instead: no Linux VM, the repo on the Windows file system, and the same tools that build the Windows desktop app.

[psmux](https://github.com/psmux/psmux) is a tmux-compatible terminal multiplexer for Windows (MIT, Rust, ConPTY). It reads tmux's commands, flags and format variables (`-L`, `-f`, `new-session -d -s -c -x -y`, `attach-session`, `list-sessions -F`, `send-keys -l`, `set-option @option`, `kill-session`, `#{pane_current_command}` and the rest the Assistant uses), its server outlives its clients, and its default shell is PowerShell. It installs with `winget install psmux`, Scoop, Chocolatey or Cargo. That makes it a drop-in for the one place we call tmux, so this needs one code path with a different binary, not a second implementation.

## Decision

- **Windows is a supported development OS, natively in PowerShell** (pwsh 7, or Windows PowerShell 5.1), with Docker Desktop for Postgres and Mailpit. WSL2 is no longer the documented route.
- **The Assistant's terminals use psmux on Windows and tmux on macOS/Linux,** through the same `TmuxMultiplexer`:
  - The binary is resolved to a full path with the `which` package (it applies `PATHEXT`), because node-pty on Windows doesn't search `PATH` the way a shell does.
  - psmux gets its own config, `apps/assistant/psmux.conf`, on its own server (`psmux -L chainsaw`), like tmux's.
  - The attach command shown in the UI names the program (`psmux -L chainsaw attach -t <name>`).
  - Commands typed into a terminal are quoted for that shell: POSIX `'…'\''…'` or PowerShell `'…''…'`.
  - Every multiplexer call drops `TMUX`, `TMUX_PANE`, `PSMUX_ACTIVE` and `PSMUX_SESSION` from its environment, so an Assistant started inside tmux or psmux can still attach (both refuse to nest otherwise). On Windows it also drops `SHELL`, which psmux would otherwise prefer over PowerShell (Git Bash sets it).
  - Without psmux, the plain-shell fallback runs PowerShell, and the install hint is `winget install psmux`.
- **The rest of the repo stays shell-neutral:** package scripts set variables with `cross-env`, Node scripts spawn `process.execPath` instead of shell commands, and `.gitattributes` keeps LF line endings on Windows checkouts.

## Alternatives considered

- **Keep WSL2 (0028):** works today, but the owner wants native Windows, and WSL puts the repo on a separate file system from Windows build tools.
- **Support both WSL2 and native:** two documented routes to keep working for no gain once native works.
- **No multiplexer on Windows (plain shells only):** agents would stop whenever the Assistant restarts, which is what 0028 set out to avoid.
- **Our own session daemon:** rebuilding what psmux already does.

## Consequences

- psmux is young (3.x) and hasn't been tested with node-pty here (the template's CI and this work run on Linux). The first Windows run of the Assistant is the real test. Problems go in "Known gotchas" in `docs/DEBUGGING.md`, and the plain-shell fallback still works if psmux misbehaves.
- node-pty ships prebuilt Windows binaries (x64, arm64), so Windows needs no C++ build tools for it.
- Kamal is a Ruby tool. Deploys run on the server through the release controller, not on the development machine, so Windows doesn't need it for the normal path; running it by hand on Windows needs Ruby or Kamal's Docker image.
- Tooling and docs must keep working in PowerShell: no `VAR=value cmd` in scripts, no shell scripts in the dev path.
