// The seam between the Assistant and whatever keeps terminal sessions alive (docs/adr/0028, 0029):
// tmux on macOS/Linux, psmux (a tmux-compatible multiplexer) in native PowerShell on Windows.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { IPty } from "node-pty";
import which from "which";
import type { TerminalSession } from "../../shared/api.ts";

/** How text typed into a terminal is quoted: POSIX shells, or PowerShell on Windows. */
export type ShellFlavour = "posix" | "powershell";

export interface Multiplexer {
  readonly mode: "tmux" | "plain";
  /** The program keeping sessions alive ("tmux" or "psmux"), or the one to install for that. */
  readonly program: "tmux" | "psmux";
  /** How to get persistent sessions, when they aren't available. */
  readonly installHint: string | null;
  readonly shell: ShellFlavour;
  list(): Promise<TerminalSession[]>;
  /** Starts a session in the repo folder and returns its name. */
  create(label: string): Promise<string>;
  /** Types text into the session without pressing Enter. */
  type(name: string, text: string): Promise<void>;
  rename(name: string, label: string): Promise<void>;
  kill(name: string): Promise<void>;
  /** A pty showing the session; killing it only detaches (tmux) or leaves the shell running (plain). */
  attach(name: string, size: { cols: number; rows: number }): Promise<Attachment>;
  /** Stops anything that shouldn't outlive the Assistant. */
  close(): Promise<void>;
}

export interface Attachment {
  /** Output written so far, replayed to a reconnecting browser (plain mode only; tmux redraws). */
  backlog: string;
  pty: Pick<IPty, "onData" | "onExit" | "write" | "resize">;
  detach: () => void;
}

/** `chainsaw-<folder>-<hash>`: stable across app renames, distinct per checkout. */
export function sessionPrefix(root: string): string {
  const folder = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24);
  const hash = createHash("sha256").update(root).digest("hex").slice(0, 6);
  return `chainsaw-${folder || "app"}-${hash}`;
}

const SHELLS = new Set([
  "bash",
  "zsh",
  "fish",
  "sh",
  "dash",
  "ksh",
  "tcsh",
  "nu",
  "login",
  "pwsh",
  "powershell",
  "cmd",
]);

/** True when something other than an idle shell is in the foreground. */
export function isBusy(command: string): boolean {
  const name = command
    .replace(/^-/, "")
    .replace(/\.exe$/i, "")
    .toLowerCase();
  return name !== "" && !SHELLS.has(name);
}

export function shellFlavour(platform: NodeJS.Platform = process.platform): ShellFlavour {
  return platform === "win32" ? "powershell" : "posix";
}

/** The program and arguments for a new shell: the login shell on POSIX, PowerShell on Windows. */
export async function userShell(
  platform: NodeJS.Platform = process.platform,
): Promise<{ file: string; args: string[] }> {
  if (platform === "win32") {
    // node-pty doesn't search PATH with PATHEXT on Windows, so resolve the full path.
    const file =
      (await which("pwsh", { nothrow: true })) ??
      (await which("powershell", { nothrow: true })) ??
      "powershell.exe";
    return { file, args: ["-NoLogo"] };
  }
  return { file: process.env.SHELL ?? "/bin/bash", args: ["-l"] };
}

// Set inside a tmux/psmux session; with them, the multiplexer refuses to attach ("sessions should be
// nested with care"), so an Assistant started from inside one would show no terminals.
const NESTING_VARIABLES = ["TMUX", "TMUX_PANE", "PSMUX_ACTIVE", "PSMUX_SESSION"];

/** The environment for multiplexer commands and the shells they start. */
export function multiplexerEnv(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  // psmux starts $SHELL when it's set (e.g. by Git Bash); the Windows default is PowerShell.
  const dropped = new Set(
    platform === "win32" ? [...NESTING_VARIABLES, "SHELL"] : NESTING_VARIABLES,
  );
  const out: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(env).filter(([key]) => !dropped.has(key)),
  );
  out.TERM = "xterm-256color";
  return out;
}
