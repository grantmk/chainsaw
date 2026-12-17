// Shared by the server tests: a temp repo root and a raw HTTP client that can set Host/Origin
// (fetch can't), so the security checks can be tested as a browser or attacker would hit them.
import type { ProvisionStepOptions } from "./provision.ts";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CreateRepo, TerminalSession } from "../shared/api.ts";
import { startAssistant, type RunningAssistant } from "./app.ts";
import { cookieName } from "./security.ts";
import type { GitHubCli } from "./github.ts";
import type { ClientOptions } from "@chainsaw/cli/search-console";
import { fakeFetch, memoryStore } from "@chainsaw/cli/keys";
import type { KeysOptions } from "./keys.ts";
import type { Attachment, Multiplexer } from "./terminals/multiplexer.ts";

const run = promisify(execFile);

export const TEMPLATE_CONFIG = fileURLToPath(
  new URL("../../../chainsaw.config.ts", import.meta.url),
);

/** tmux's kill-server leaves the socket file behind (psmux on Windows uses a port file it removes). */
export async function removeSocketFile(socket: string): Promise<void> {
  if (process.platform === "win32") return;
  const dir = join(process.env.TMUX_TMPDIR ?? "/tmp", `tmux-${String(process.getuid?.() ?? 0)}`);
  await rm(join(dir, socket), { force: true });
}

export async function tempRoot(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), "assistant-"));
  await copyFile(TEMPLATE_CONFIG, join(root, "chainsaw.config.ts"));
  return { root, cleanup: () => rm(root, { recursive: true, force: true }) };
}

/** A `gh` stand-in: never touches GitHub. `create` adds the origin remote, as gh does. */
export class FakeGitHub implements GitHubCli {
  login: string | null = "octo";
  installed = true;
  orgs = ["acme"];
  failCreate: string | null = null;
  readonly created: { repo: CreateRepo; push: boolean }[] = [];
  readonly existing = new Map<string, string>();

  account() {
    return Promise.resolve(
      this.installed ? { login: this.login, orgs: this.login ? this.orgs : [] } : null,
    );
  }
  async create(root: string, repo: CreateRepo, push: boolean) {
    if (this.failCreate) throw Object.assign(new Error("gh failed"), { stderr: this.failCreate });
    this.created.push({ repo, push });
    await run(
      "git",
      ["remote", "add", "origin", `https://github.com/${repo.owner}/${repo.name}.git`],
      {
        cwd: root,
      },
    );
  }
  cloneUrl(repo: string) {
    return Promise.resolve(this.existing.get(repo) ?? null);
  }
}

/** A multiplexer that records what it's asked to do; attach echoes input back. */
export class FakeMultiplexer implements Multiplexer {
  readonly mode = "plain";
  readonly program = "tmux";
  readonly installHint = null;
  readonly shell = "posix";
  readonly sessions = new Map<string, { label: string; typed: string }>();

  list(): Promise<TerminalSession[]> {
    return Promise.resolve(
      [...this.sessions].map(([name, s]) => ({
        name,
        label: s.label,
        command: "bash",
        busy: false,
        attachCommand: null,
      })),
    );
  }
  create(label: string): Promise<string> {
    const name = `chainsaw-test-${String(this.sessions.size)}`;
    this.sessions.set(name, { label, typed: "" });
    return Promise.resolve(name);
  }
  private get(name: string) {
    const session = this.sessions.get(name);
    if (!session) throw new Error(`no such session: ${name}`);
    return session;
  }
  type(name: string, text: string): Promise<void> {
    this.get(name).typed += text;
    return Promise.resolve();
  }
  rename(name: string, label: string): Promise<void> {
    this.get(name).label = label;
    return Promise.resolve();
  }
  kill(name: string): Promise<void> {
    this.sessions.delete(name);
    return Promise.resolve();
  }
  attach(name: string): Promise<Attachment> {
    this.get(name);
    const listeners: ((data: string) => void)[] = [];
    return Promise.resolve({
      backlog: "hello\r\n",
      pty: {
        onData: (listener) => {
          listeners.push(listener);
          return { dispose: () => undefined };
        },
        onExit: () => ({ dispose: () => undefined }),
        write: (data) => {
          for (const listener of listeners) listener(`echo:${data.toString()}`);
        },
        resize: () => undefined,
      },
      detach: () => undefined,
    });
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export interface Harness {
  assistant: RunningAssistant;
  port: number;
  token: string;
  root: string;
  multiplexer: FakeMultiplexer;
  cookie: string;
  origin: string;
  call(
    method: string,
    path: string,
    options?: { headers?: Record<string, string>; body?: unknown },
  ): Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>;
  /** A same-origin request from the Assistant's own page. */
  api(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown }>;
  stop(): Promise<void>;
}

let nextPort = 4970 + Math.floor(Math.random() * 500);

export async function startHarness(
  options: {
    path?: string;
    github?: GitHubCli;
    templateRepo?: string;
    searchConsole?: ClientOptions;
    /** Defaults to a memory store and a fetch that reaches nothing: tests never touch the keychain. */
    keys?: KeysOptions;
    provision?: ProvisionStepOptions;
  } = {},
): Promise<Harness> {
  const { root, cleanup } = await tempRoot();
  const token = "test-token-0123456789";
  const multiplexer = new FakeMultiplexer();
  const start = (port: number) =>
    startAssistant({
      root,
      port,
      token,
      multiplexer,
      ui: false,
      ...(options.path === undefined ? {} : { path: options.path }),
      github: options.github ?? new FakeGitHub(),
      ...(options.templateRepo === undefined ? {} : { templateRepo: options.templateRepo }),
      ...(options.searchConsole === undefined ? {} : { searchConsole: options.searchConsole }),
      ...(options.provision === undefined ? {} : { provision: options.provision }),
      // The key's public facts go in the temp root, never the real ~/.chainsaw.
      keys: {
        store: memoryStore(),
        fetch: fakeFetch().fetch,
        home: join(root, ".chainsaw-home"),
        ...options.keys,
      },
    });
  // Skip ports we can't bind: in use, or reserved by Windows (5357, and Hyper-V/WSL's excluded
  // ranges, `netsh interface ipv4 show excludedportrange protocol=tcp`), which fail with EACCES.
  let port = nextPort++;
  let assistant: RunningAssistant | undefined;
  for (let attempt = 0; !assistant; attempt++) {
    try {
      assistant = await start(port);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 20 || (code !== "EACCES" && code !== "EADDRINUSE")) throw error;
      port = nextPort++;
    }
  }
  const cookie = `${cookieName(port)}=${token}`;
  const origin = `http://127.0.0.1:${String(port)}`;

  const call: Harness["call"] = (method, path, opts = {}) =>
    new Promise((resolve, reject) => {
      const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          headers: {
            host: `127.0.0.1:${String(port)}`,
            ...(payload ? { "content-type": "application/json" } : {}),
            ...opts.headers,
          },
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (chunk: string) => (body += chunk));
          res.on("end", () => {
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
          });
        },
      );
      req.on("error", reject);
      req.end(payload);
    });

  return {
    assistant,
    port,
    token,
    root,
    multiplexer,
    cookie,
    origin,
    call,
    api: async (method, path, body) => {
      const res = await call(method, path, { headers: { cookie, origin }, body });
      return { status: res.status, json: res.body ? (JSON.parse(res.body) as unknown) : null };
    },
    stop: async () => {
      await assistant.close();
      await cleanup();
    },
  };
}
