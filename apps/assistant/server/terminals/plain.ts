// Fallback when tmux (psmux on Windows) isn't installed: shells that live as long as the Assistant
// does (docs/adr/0028). A reconnecting browser gets the recent output replayed.
import { randomBytes } from "node:crypto";
import { spawn, type IPty } from "node-pty";
import type { TerminalSession } from "../../shared/api.ts";
import {
  multiplexerEnv,
  sessionPrefix,
  shellFlavour,
  userShell,
  type Attachment,
  type Multiplexer,
} from "./multiplexer.ts";
import { tmuxProgramName } from "./tmux.ts";

const BACKLOG_LIMIT = 200_000;

interface Shell {
  pty: IPty;
  label: string;
  backlog: string;
  created: number;
}

export function tmuxInstallHint(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") return "winget install psmux  (or scoop install psmux)";
  return platform === "darwin"
    ? "brew install tmux"
    : "sudo apt install tmux  (or your distribution's package manager)";
}

export class PlainMultiplexer implements Multiplexer {
  readonly mode = "plain";
  readonly program = tmuxProgramName();
  readonly installHint = tmuxInstallHint();
  readonly shell = shellFlavour();
  private readonly root: string;
  private readonly prefix: string;
  private readonly shells = new Map<string, Shell>();
  private counter = 0;

  constructor(options: { root: string }) {
    this.root = options.root;
    this.prefix = sessionPrefix(options.root);
  }

  private get(name: string): Shell {
    const shell = this.shells.get(name);
    if (!shell) throw new Error(`no such session: ${name}`);
    return shell;
  }

  list(): Promise<TerminalSession[]> {
    return Promise.resolve(
      [...this.shells.entries()]
        .sort(([, a], [, b]) => a.created - b.created)
        .map(([name, shell]) => ({
          name,
          label: shell.label,
          command: shell.pty.process,
          busy: false,
          attachCommand: null,
        })),
    );
  }

  async create(label: string): Promise<string> {
    const name = `${this.prefix}-${randomBytes(3).toString("hex")}`;
    const { file, args } = await userShell();
    const pty = spawn(file, args, {
      name: "xterm-256color",
      cols: 120,
      rows: 32,
      cwd: this.root,
      env: multiplexerEnv(),
    });
    const shell: Shell = { pty, label, backlog: "", created: this.counter++ };
    pty.onData((data) => {
      shell.backlog = (shell.backlog + data).slice(-BACKLOG_LIMIT);
    });
    pty.onExit(() => this.shells.delete(name));
    this.shells.set(name, shell);
    return name;
  }

  type(name: string, text: string): Promise<void> {
    this.get(name).pty.write(text);
    return Promise.resolve();
  }

  rename(name: string, label: string): Promise<void> {
    this.get(name).label = label;
    return Promise.resolve();
  }

  kill(name: string): Promise<void> {
    this.get(name).pty.kill();
    this.shells.delete(name);
    return Promise.resolve();
  }

  attach(name: string, size: { cols: number; rows: number }): Promise<Attachment> {
    const shell = this.get(name);
    shell.pty.resize(size.cols, size.rows);
    // The shell keeps running after the browser goes; only our listeners are dropped.
    const listeners: { dispose(): void }[] = [];
    const pty: Attachment["pty"] = {
      onData: (listener) => {
        const disposable = shell.pty.onData(listener);
        listeners.push(disposable);
        return disposable;
      },
      onExit: (listener) => {
        const disposable = shell.pty.onExit(listener);
        listeners.push(disposable);
        return disposable;
      },
      write: (data) => {
        shell.pty.write(data);
      },
      resize: (cols, rows) => {
        shell.pty.resize(cols, rows);
      },
    };
    return Promise.resolve({
      backlog: shell.backlog,
      pty,
      detach: () => {
        for (const listener of listeners) listener.dispose();
      },
    });
  }

  close(): Promise<void> {
    for (const shell of this.shells.values()) shell.pty.kill();
    this.shells.clear();
    return Promise.resolve();
  }
}
