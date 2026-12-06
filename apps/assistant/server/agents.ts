// Coding agents the Assistant can hand work to: whichever are on PATH (docs/adr/0028 "Hand-off").
import { access, constants } from "node:fs/promises";
import { delimiter, join } from "node:path";
import type { Agent } from "../shared/api.ts";

export const KNOWN_AGENTS: readonly Agent[] = [
  { id: "claude", name: "Claude Code", command: "claude" },
  { id: "codex", name: "Codex", command: "codex" },
  { id: "cursor-agent", name: "Cursor Agent", command: "cursor-agent" },
  { id: "gemini", name: "Gemini CLI", command: "gemini" },
];

async function onPath(command: string, path: string): Promise<boolean> {
  for (const dir of path.split(delimiter).filter(Boolean)) {
    try {
      await access(join(dir, command), constants.X_OK);
      return true;
    } catch {
      // not in this directory
    }
  }
  return false;
}

export async function installedAgents(path = process.env.PATH ?? ""): Promise<Agent[]> {
  const found = await Promise.all(KNOWN_AGENTS.map((agent) => onPath(agent.command, path)));
  return KNOWN_AGENTS.filter((_, i) => found[i]);
}

/** The remembered agent if it's still installed, else the first installed one (Claude Code first). */
export function chosenAgent(installed: Agent[], remembered: string | undefined): string | null {
  if (remembered && installed.some((a) => a.id === remembered)) return remembered;
  return installed[0]?.id ?? null;
}

function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

/** The command line typed into a terminal to start an agent on a prompt (never run for the user). */
export function agentCommand(agent: Agent, prompt: string): string {
  // Gemini CLI's positional prompt runs once and exits; -i keeps the session interactive.
  const flag = agent.id === "gemini" ? " -i" : "";
  return `${agent.command}${flag} ${shellQuote(prompt)}`;
}
