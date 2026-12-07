// Terminal sessions on the Assistant's own tmux server (`tmux -L chainsaw`), so agents keep running
// when the browser or the Assistant closes (docs/adr/0028). On Windows the server is psmux, which
// takes the same commands and runs PowerShell (docs/adr/0029).
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { spawn } from "node-pty";
import which from "which";
import type { TerminalSession } from "../../shared/api.ts";
import {
  isBusy,
  multiplexerEnv,
  sessionPrefix,
  shellFlavour,
  type Attachment,
  type Multiplexer,
} from "./multiplexer.ts";

const run = promisify(execFile);

export const TMUX_SOCKET = "chainsaw";
const LABEL_OPTION = "@chainsaw_label";

/** The tmux-compatible program for this platform, resolved to a full path. */
export interface TmuxProgram {
  name: "tmux" | "psmux";
  path: string;
}

export function tmuxProgramName(platform: NodeJS.Platform = process.platform): TmuxProgram["name"] {
  return platform === "win32" ? "psmux" : "tmux";
}

/** tmux (macOS/Linux) or psmux (Windows) when it's installed and runs, else null. */
export async function findTmux(
  platform: NodeJS.Platform = process.platform,
): Promise<TmuxProgram | null> {
  const name = tmuxProgramName(platform);
  // A full path: node-pty on Windows doesn't apply PATHEXT, so a bare "psmux" wouldn't start.
  const path = await which(name, { nothrow: true });
  if (!path) return null;
  try {
    await run(path, ["-V"], { env: multiplexerEnv(process.env, platform) });
    return { name, path };
  } catch {
    return null;
  }
}

function configFile(name: TmuxProgram["name"]): string {
  return fileURLToPath(new URL(`../../${name}.conf`, import.meta.url));
}

export class TmuxMultiplexer implements Multiplexer {
  readonly mode = "tmux";
  readonly program: TmuxProgram["name"];
  readonly installHint = null;
  readonly shell = shellFlavour();
  private readonly path: string;
  private readonly root: string;
  private readonly prefix: string;
  private readonly socket: string;

  constructor(options: { root: string; program: TmuxProgram; socket?: string }) {
    this.root = options.root;
    this.program = options.program.name;
    this.path = options.program.path;
    this.prefix = sessionPrefix(options.root);
    this.socket = options.socket ?? TMUX_SOCKET;
  }

  private base(): string[] {
    // -f only applies when this call starts the server; later calls reuse it.
    return ["-L", this.socket, "-f", configFile(this.program)];
  }

  private async tmux(...args: string[]): Promise<string> {
    const { stdout } = await run(this.path, [...this.base(), ...args], { env: multiplexerEnv() });
    return stdout;
  }

  private own(name: string): string {
    if (!name.startsWith(`${this.prefix}-`) || !/^[a-z0-9-]+$/.test(name)) {
      throw new Error(`not one of this checkout's sessions: ${name}`);
    }
    return name;
  }

  async list(): Promise<TerminalSession[]> {
    let out: string;
    try {
      out = await this.tmux(
        "list-sessions",
        "-F",
        // tmux prints control characters (tabs too) as "_", so fields are split on "|";
        // the label comes last and may contain anything.
        `#{session_name}|#{session_created}|#{pane_current_command}|#{${LABEL_OPTION}}`,
      );
    } catch {
      return []; // no server running yet means no sessions
    }
    return out
      .split(/\r?\n/)
      .filter((line) => line.startsWith(`${this.prefix}-`))
      .map((line) => {
        const [name = "", created = "0", command = "", ...rest] = line.split("|");
        const label = rest.join("|");
        return { name, created: Number(created), command, label };
      })
      .sort((a, b) => a.created - b.created || a.name.localeCompare(b.name))
      .map(({ name, command, label }) => ({
        name,
        label: label || "Terminal",
        command,
        busy: isBusy(command),
        attachCommand: `${this.program} -L ${this.socket} attach -t ${name}`,
      }));
  }

  async create(label: string): Promise<string> {
    const name = `${this.prefix}-${randomBytes(3).toString("hex")}`;
    await this.tmux("new-session", "-d", "-s", name, "-c", this.root, "-x", "120", "-y", "32");
    await this.tmux("set-option", "-t", name, LABEL_OPTION, label);
    return name;
  }

  async type(name: string, text: string): Promise<void> {
    // -l: literal text, so nothing in it is read as a key name, and no Enter is sent.
    await this.tmux("send-keys", "-t", this.own(name), "-l", text);
  }

  async rename(name: string, label: string): Promise<void> {
    await this.tmux("set-option", "-t", this.own(name), LABEL_OPTION, label);
  }

  async kill(name: string): Promise<void> {
    await this.tmux("kill-session", "-t", this.own(name));
  }

  attach(name: string, size: { cols: number; rows: number }): Promise<Attachment> {
    const pty = spawn(this.path, [...this.base(), "attach-session", "-t", this.own(name)], {
      name: "xterm-256color",
      cols: size.cols,
      rows: size.rows,
      cwd: this.root,
      env: multiplexerEnv(),
    });
    // Killing the client detaches it; the session keeps running.
    return Promise.resolve({
      backlog: "",
      pty,
      detach: () => {
        pty.kill();
      },
    });
  }

  async close(): Promise<void> {
    // Sessions outlive the Assistant on purpose.
  }
}
