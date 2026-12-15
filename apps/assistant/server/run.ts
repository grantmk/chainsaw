// The Run step: start, stop and open each part of the app on this computer with a button, while
// the commands run in the background and their progress shows on the page (docs/adr/0037).
import {
  spawn,
  type ChildProcess,
  type SpawnOptionsWithStdioTuple,
  type StdioNull,
  type StdioPipe,
} from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { parseEnv, stripVTControlCharacters } from "node:util";
import type { PartAction, PartLink, PartState, PartStatus } from "../shared/api.ts";

/** A command run in the root folder. `ready`: a long-running command is up once a line matches. */
export interface CommandStep {
  label: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  long?: boolean;
  ready?: RegExp;
  /** A non-zero exit means "found things", not "broke": shown as this notice with the output. */
  findings?: string;
  /** A long command: the next step waits for its ready line, and it fails if it ends first. */
  waitReady?: boolean;
}
export interface FunctionStep {
  label: string;
  run: () => Promise<void>;
}
export type Step = CommandStep | FunctionStep;

export interface ActionSpec {
  label: string;
  primary?: boolean;
  /** start: offered when stopped. stop: when running. any: whenever it isn't busy. */
  when: "start" | "stop" | "any";
  /** Parts that must be running first; they're started automatically. */
  needs?: string[];
  /** Said on the card when it worked (e.g. "The installer is ready"), or worked out then. */
  done?: string | (() => string);
  /** Hidden unless this says it applies (e.g. "Show installer" once there is one). */
  available?: () => boolean;
  steps: (env: Ports) => Step[];
}

export interface PartSpec {
  id: string;
  /** service: something that stays running (start/stop). task: something that runs and finishes. */
  kind: "service" | "task";
  title: string;
  description: string;
  /** Whether it's up, from the outside (a port answering). Without it: its long command is ready. */
  isUp?: (env: Ports) => Promise<boolean>;
  links?: (env: Ports) => PartLink[];
  unavailable?: () => Promise<string | null>;
  /** Looks at this computer again (e.g. which phones are plugged in) before each status. */
  refresh?: () => Promise<void>;
  /** What to do next, in words, from what refresh found. */
  hint?: () => string | null;
  actions: Record<string, ActionSpec>;
}

export type Ports = Record<string, string>;

interface Job {
  action: string;
  activity: string | null;
  running: boolean;
  error: string | null;
  notice: string | null;
  child: ChildProcess | null;
  ready: boolean;
  log: string[];
}

const LOG_LINES = 400;
const EMPTY_JOB: Job = {
  action: "",
  activity: null,
  running: false,
  error: null,
  notice: null,
  child: null,
  ready: false,
  log: [],
};
const windows = process.platform === "win32";

export class Runner {
  private readonly jobs = new Map<string, Job>();

  private readonly root: string;
  private readonly parts: PartSpec[];
  private readonly defaults: Ports;

  constructor(root: string, parts: PartSpec[], defaults: Ports = {}) {
    this.root = root;
    this.parts = parts;
    this.defaults = defaults;
  }

  /** This project's ports and URLs from .env, over the defaults. */
  env(): Ports {
    const file = join(this.root, ".env");
    const values = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
    const env: Ports = { ...this.defaults };
    for (const [key, value] of Object.entries(values)) if (value !== undefined) env[key] = value;
    return env;
  }

  async statuses(): Promise<PartStatus[]> {
    const env = this.env();
    return Promise.all(this.parts.map((part) => this.status(part, env)));
  }

  private async isUp(part: PartSpec, env: Ports): Promise<boolean> {
    if (part.isUp) return part.isUp(env);
    const job = this.jobs.get(part.id);
    return Boolean(job?.child && job.ready);
  }

  private async status(part: PartSpec, env: Ports): Promise<PartStatus> {
    await part.refresh?.();
    const job = this.jobs.get(part.id);
    const [up, unavailable] = await Promise.all([
      this.isUp(part, env),
      part.unavailable?.() ?? Promise.resolve(null),
    ]);
    // A long command counts as starting until the part answers (or prints its ready line).
    const busy = Boolean(job?.running) || Boolean(job?.child && !(part.isUp ? up : job.ready));
    const action = job ? part.actions[job.action] : undefined;
    let state: PartState;
    if (busy && action?.when === "stop") state = "stopping";
    else if (busy && action?.when === "any") state = "working";
    else if (up) state = "running";
    else if (busy) state = "starting";
    else if (job?.error) state = "failed";
    else if (part.kind === "task" && job) state = "done";
    else state = "stopped";

    const actions: PartAction[] = [];
    if (!busy && !unavailable) {
      for (const [id, spec] of Object.entries(part.actions)) {
        if (spec.available && !spec.available()) continue;
        const offered =
          spec.when === "any" ||
          (spec.when === "start" && !up) ||
          // Only stop what can be stopped: its long command is ours, or it has stop steps.
          (spec.when === "stop" && up);
        if (offered)
          actions.push({ id, label: spec.label, ...(spec.primary ? { primary: true } : {}) });
      }
    }
    return {
      id: part.id,
      kind: part.kind,
      title: part.title,
      description: part.description,
      state,
      activity: busy ? (job?.activity ?? null) : null,
      // An error shows even while the part runs (a later step failed after its server came up).
      error: busy ? null : (job?.error ?? null),
      notice: busy ? null : (job?.notice ?? null),
      links: up ? (part.links?.(env) ?? []) : [],
      actions,
      log: job?.log ?? [],
      unavailable,
      hint: part.hint?.() ?? null,
    };
  }

  /**
   * Stops a service this Assistant started and starts it again (e.g. so it picks up the tunnel's
   * addresses), or just starts it; resolves once it's up.
   */
  async restart(partId: string): Promise<void> {
    const part = this.parts.find((p) => p.id === partId);
    if (!part) throw new Error("There's no such part.");
    const job = this.jobs.get(partId);
    if (job?.child) {
      await this.kill(job);
      // Its children (turbo, Metro, the API) can outlive the command for a moment: wait until
      // nothing answers, so the new start doesn't find the old ports still taken.
      const deadline = Date.now() + 30_000;
      while ((await this.isUp(part, this.env())) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (await this.isUp(part, this.env())) {
        throw new Error(`${part.title} didn't stop within 30 seconds: try again.`);
      }
    } else if (await this.isUp(part, this.env())) {
      throw new Error(
        `${part.title} was started outside the Assistant (in a terminal?): stop it there, then try again.`,
      );
    }
    const quiet: Job = { ...EMPTY_JOB, log: [] };
    await this.ensureUp(partId, quiet);
  }

  /** Whether a long command this Assistant started for the part is up (its ready line seen). */
  running(partId: string): boolean {
    const job = this.jobs.get(partId);
    return Boolean(job?.child && job.ready);
  }

  /** Starts an action in the background; the page follows it through statuses(). */
  async act(
    partId: string,
    actionId: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    const part = this.parts.find((p) => p.id === partId);
    const action = part?.actions[actionId];
    if (!part || !action) return { ok: false, error: "There's no such button." };
    const current = this.jobs.get(partId);
    if (current?.running) return { ok: false, error: "It's still busy with the last button." };
    if (action.when === "stop" && !current?.child && action.steps(this.env()).length === 0) {
      return {
        ok: false,
        error: "This was started outside the Assistant (in a terminal?), so stop it there.",
      };
    }
    if (action.when === "stop" && current?.child) await this.kill(current);

    const job: Job = {
      action: actionId,
      activity: null,
      running: true,
      error: null,
      notice: null,
      child: null,
      ready: false,
      log: current?.child && action.when !== "stop" ? current.log : [],
    };
    this.jobs.set(partId, job);
    void this.runAction(action, job);
    return { ok: true };
  }

  private async runAction(action: ActionSpec, job: Job): Promise<void> {
    try {
      for (const needed of action.needs ?? []) await this.ensureUp(needed, job);
      for (const step of action.steps(this.env())) {
        job.activity = step.label;
        this.write(job, `▶ ${step.label}`);
        if ("run" in step) await step.run();
        else await this.runCommand(step, job);
      }
      const done = typeof action.done === "function" ? action.done() : action.done;
      if (done && !job.notice) job.notice = done;
    } catch (error) {
      job.error = error instanceof Error ? error.message : String(error);
      this.write(job, `✖ ${job.error}`);
    } finally {
      job.running = false;
      if (!job.child) job.activity = null;
    }
  }

  /**
   * Starts a part this action needs, if it isn't up, and waits until it is and its own button has
   * finished (e.g. the tunnel restarting the app after it connects).
   */
  private async ensureUp(partId: string, job: Job): Promise<void> {
    const part = this.parts.find((p) => p.id === partId);
    if (!part) return;
    const settled = async () =>
      (await this.isUp(part, this.env())) && !this.jobs.get(partId)?.running;
    if (await settled()) return;
    const start = Object.entries(part.actions).find(([, a]) => a.when === "start");
    if (!start) return;
    job.activity = `Starting ${part.title.toLowerCase()} first`;
    this.write(job, `▶ ${job.activity}`);
    const started = this.jobs.get(partId);
    if (!started?.running && !started?.child && !(await this.isUp(part, this.env()))) {
      await this.act(partId, start[0]);
    }
    const deadline = Date.now() + 10 * 60_000;
    while (Date.now() < deadline) {
      if (await settled()) return;
      const theirs = this.jobs.get(partId);
      if (theirs && !theirs.running && theirs.error) {
        throw new Error(`${part.title} didn't start: ${theirs.error}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error(`${part.title} didn't start within 10 minutes.`);
  }

  private runCommand(step: CommandStep, job: Job): Promise<void> {
    return new Promise((resolve, reject) => {
      // Windows: pnpm is a .cmd script, so it runs through the shell, as one quoted command line.
      // A batch script's arguments also split at ; , and = unless quoted.
      const quote = (arg: string) =>
        /[\s&()^|<>";,=]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg;
      const options: SpawnOptionsWithStdioTuple<StdioNull, StdioPipe, StdioPipe> = {
        cwd: step.cwd ?? this.root,
        // No colours or progress bars: the page shows the output as plain lines.
        env: { ...process.env, FORCE_COLOR: "0", CARGO_TERM_PROGRESS_WHEN: "never", ...step.env },
        stdio: ["ignore", "pipe", "pipe"],
        // POSIX: its own process group, so stopping reaches the children.
        detached: !windows,
        windowsHide: true,
      };
      const child = windows
        ? spawn([step.command, ...step.args].map(quote).join(" "), { ...options, shell: true })
        : spawn(step.command, step.args, options);
      let partial = "";
      const isReady = (line: string) => Boolean(step.ready?.test(stripVTControlCharacters(line)));
      const onData = (chunk: Buffer) => {
        // Progress bars redraw with a bare \r; each redraw is a line of its own.
        const lines = (partial + chunk.toString("utf8")).split(/\r\n|\r|\n/);
        partial = lines.pop() ?? "";
        for (const line of lines) {
          this.write(job, line);
          if (step.long && !job.ready && isReady(line)) job.ready = true;
        }
        // A ready line may come without its line ending (the program keeps running after it).
        if (step.long && !job.ready && isReady(partial)) job.ready = true;
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.on("error", (error) => {
        reject(new Error(`${step.label}: ${error.message}`));
      });
      if (step.long) {
        job.child = child;
        if (!step.ready) job.ready = true;
        child.on("exit", (code) => {
          if (job.child === child) {
            const wasReady = job.ready;
            job.child = null;
            job.ready = false;
            job.activity = null;
            if (step.waitReady && !wasReady) {
              reject(
                new Error(`${step.label} stopped before it was ready. The details below say why.`),
              );
            } else if (code !== 0 && code !== null && !job.error) {
              job.error = `${step.label}: it stopped (exit code ${String(code)}). The details below say why.`;
            }
          }
        });
        if (!step.waitReady || job.ready) {
          resolve();
          return;
        }
        const timer = setInterval(() => {
          if (job.ready) {
            clearInterval(timer);
            resolve();
          } else if (job.child !== child) clearInterval(timer);
        }, 100);
        return;
      }
      child.on("exit", (code) => {
        if (partial) this.write(job, partial);
        if (code === 0) resolve();
        else if (step.findings) {
          job.notice = step.findings;
          resolve();
        } else
          reject(
            new Error(
              `${step.label} failed (exit code ${String(code)}). The details below say why.`,
            ),
          );
      });
    });
  }

  private write(job: Job, line: string): void {
    const clean = stripVTControlCharacters(line).trimEnd();
    // pnpm's own lines ("> pkg@ script", "> the command", "ELIFECYCLE …") say nothing the card doesn't.
    if (!clean || /^> |ELIFECYCLE/.test(clean)) return;
    job.log.push(clean);
    if (job.log.length > LOG_LINES) job.log.splice(0, job.log.length - LOG_LINES);
  }

  private async kill(job: Job): Promise<void> {
    const child = job.child;
    if (!child?.pid) return;
    job.child = null;
    job.ready = false;
    const exited = new Promise<void>((resolve) => {
      if (child.exitCode !== null) resolve();
      else
        child.once("exit", () => {
          resolve();
        });
    });
    try {
      if (windows) {
        // /T: the whole tree (pnpm → turbo → node …); Windows has no process groups to signal.
        spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else {
        process.kill(-child.pid, "SIGTERM");
      }
    } catch {
      // already gone
    }
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 15_000))]);
  }

  /** Stops everything the Assistant started (it's closing). */
  async close(): Promise<void> {
    await Promise.all([...this.jobs.values()].map((job) => this.kill(job)));
  }
}

/** Whether something answers at `url` (any HTTP status). */
export async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

/** Whether a TCP port on this machine accepts connections. */
export function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1000, () => {
      done(false);
    });
    socket.once("connect", () => {
      done(true);
    });
    socket.once("error", () => {
      done(false);
    });
  });
}
