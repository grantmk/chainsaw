// Coding agents the Assistant can hand work to: whichever are on PATH (docs/adr/0028 "Hand-off").
import which from "which";
import type { Agent } from "../shared/api.ts";
import type { ShellFlavour } from "./terminals/multiplexer.ts";

export const KNOWN_AGENTS: readonly Agent[] = [
  { id: "claude", name: "Claude Code", command: "claude" },
  { id: "codex", name: "Codex", command: "codex" },
  { id: "cursor-agent", name: "Cursor Agent", command: "cursor-agent" },
  { id: "gemini", name: "Gemini CLI", command: "gemini" },
];

export async function installedAgents(path = process.env.PATH ?? ""): Promise<Agent[]> {
  // which applies PATHEXT on Windows, where npm installs agents as claude.cmd and the like.
  const found = await Promise.all(
    KNOWN_AGENTS.map((agent) => which(agent.command, { path, nothrow: true })),
  );
  return KNOWN_AGENTS.filter((_, i) => found[i] !== null);
}

/** The remembered agent if it's still installed, else the first installed one (Claude Code first). */
export function chosenAgent(installed: Agent[], remembered: string | undefined): string | null {
  if (remembered && installed.some((a) => a.id === remembered)) return remembered;
  return installed[0]?.id ?? null;
}

/** One single-quoted word: no expansion in POSIX shells or PowerShell. */
export function shellQuote(text: string, shell: ShellFlavour): string {
  // POSIX can't escape inside '…', so close, add an escaped quote, reopen; PowerShell doubles it.
  const escaped = shell === "powershell" ? text.replace(/'/g, "''") : text.replace(/'/g, `'\\''`);
  return `'${escaped}'`;
}

/** The command line typed into a terminal to start an agent on a prompt (never run for the user). */
export function agentCommand(agent: Agent, prompt: string, shell: ShellFlavour): string {
  // Gemini CLI's positional prompt runs once and exits; -i keeps the session interactive.
  const flag = agent.id === "gemini" ? " -i" : "";
  return `${agent.command}${flag} ${shellQuote(prompt, shell)}`;
}
