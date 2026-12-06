// The seam between the Assistant and whatever keeps terminal sessions alive (docs/adr/0028).
// tmux today; a native Windows implementation could slot in here without touching the UI.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { IPty } from "node-pty";
import type { TerminalSession } from "../../shared/api.ts";

export interface Multiplexer {
  readonly mode: "tmux" | "plain";
  /** How to get persistent sessions, when they aren't available. */
  readonly installHint: string | null;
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

const SHELLS = new Set(["bash", "zsh", "fish", "sh", "dash", "ksh", "tcsh", "nu", "login"]);

/** True when something other than an idle shell is in the foreground. */
export function isBusy(command: string): boolean {
  return command !== "" && !SHELLS.has(command.replace(/^-/, ""));
}

export function userShell(): string {
  return process.env.SHELL ?? "/bin/bash";
}
