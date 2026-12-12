// `chainsaw platform-check`: everything the template sets up, run in order on this machine, so each
// of macOS, Linux and Windows is known to work (docs/PLATFORMS.md). Runs in a throwaway worktree of
// HEAD with its own .env, ports and Docker project, so your checkout and its database stay untouched.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { arch, tmpdir, version as osVersion } from "node:os";
import { join } from "node:path";
import { execa } from "execa";
import { terminalMultiplexer } from "./doctor.ts";
import { addWorktree, headSha, removeWorktree, repoRoot } from "./git.ts";
import { parseEnv } from "node:util";
import {
  overlaps,
  portsOf,
  readRegistry,
  registerExisting,
  unregisterPorts,
  type Ports,
} from "./ports.ts";
import { startBackground, waitForUrl, type Background } from "./processes.ts";

/** The sequence, in order. docs/PLATFORMS.md describes each id (a test keeps the two in step). */
export const PLATFORM_STEPS = [
  { id: "tools", title: "Node, pnpm, git and a running Docker; tmux/psmux" },
  { id: "worktree", title: "Clean worktree of HEAD" },
  { id: "install", title: "pnpm install --frozen-lockfile (native modules)" },
  { id: "format", title: "Prettier check" },
  { id: "check", title: "Lint, typecheck, unit and integration tests (no cache)" },
  { id: "bootstrap", title: "pnpm bootstrap: .env, Docker services, migrate, seed, skills" },
  { id: "ports", title: "Ports differ from every other project on this machine" },
  { id: "skills", title: "Agent skills linked for Claude Code" },
  { id: "doctor", title: "chainsaw doctor runs" },
  { id: "search-terms", title: "chainsaw search-terms reads a Search Console export (no key)" },
  {
    id: "keychain",
    title: "The OS keychain stores, reads and deletes an entry (Infisical identity)",
  },
  { id: "api", title: "API and worker start; /health answers" },
  { id: "web-e2e", title: "Web build: sign in with an emailed code (Playwright)" },
  {
    id: "admin-e2e",
    title: "Admin dashboard: sign in, ban/unban, audit log, look-up (Playwright)",
  },
  { id: "site-e2e", title: "Marketing site: WordPress up, app links and /download (Playwright)" },
  { id: "desktop", title: "Desktop: Tauri build; on Windows, sign in inside the app (Playwright)" },
  { id: "metro", title: "pnpm dev starts Metro on this project's port" },
  { id: "assistant", title: "Assistant e2e: Details, save, hand-off into a terminal" },
  { id: "cleanup", title: "Stop everything, remove Docker volumes, worktree and ports" },
] as const;

export type StepId = (typeof PLATFORM_STEPS)[number]["id"];
type Status = "pass" | "warn" | "fail" | "skip";

interface StepResult {
  id: StepId;
  status: Status;
  note: string;
  seconds: number;
}

export interface PlatformCheckOptions {
  keep: boolean;
  /** Write this machine's row into docs/PLATFORMS.md. */
  record: boolean;
}

/** "macOS arm64", "Windows x64", "Linux x64": the row key in docs/PLATFORMS.md. */
export function platformName(
  platform: NodeJS.Platform = process.platform,
  cpu: string = arch(),
): string {
  const os = platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : "Linux";
  return `${os} ${cpu}`;
}

const START = "<!-- platform-results:start -->";
const END = "<!-- platform-results:end -->";

/**
 * Replaces this platform's row in the results table between the markers, or adds it. Cells the
 * check doesn't write (the hand-filled "Manual checks") are kept from the old row.
 */
export function recordResult(doc: string, cells: string[]): string {
  const start = doc.indexOf(START);
  const end = doc.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`docs/PLATFORMS.md has no ${START} … ${END} block`);
  }
  const lines = doc
    .slice(start + START.length, end)
    .trim()
    .split("\n");
  const columns = (lines[0] ?? "").split("|").length - 2;
  const index = lines.findIndex((line) => cellsOf(line)[0] === cells[0]);
  const kept = index === -1 ? [] : cellsOf(lines[index] ?? "").slice(cells.length);
  const full = [...cells, ...kept];
  while (full.length < columns) full.push("");
  const row = `| ${full.join(" | ")} |`;
  if (index === -1) lines.push(row);
  else lines[index] = row;
  return `${doc.slice(0, start + START.length)}\n${lines.join("\n")}\n${doc.slice(end)}`;
}

function cellsOf(row: string): string[] {
  return row
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

/** COMPOSE_PROJECT_NAME from a folder's .env, if it has one. */
function composeProject(dir: string): string | null {
  const envPath = join(dir, ".env");
  if (!existsSync(envPath)) return null;
  return parseEnv(readFileSync(envPath, "utf8")).COMPOSE_PROJECT_NAME ?? null;
}

async function output(command: string, args: string[]): Promise<string> {
  const result = await execa(command, args, { reject: false });
  return result.exitCode === 0 ? result.stdout.trim() : "missing";
}

async function osDescription(): Promise<string> {
  if (process.platform === "darwin") return `macOS ${await output("sw_vers", ["-productVersion"])}`;
  if (process.platform === "linux" && existsSync("/etc/os-release")) {
    const pretty = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(readFileSync("/etc/os-release", "utf8"));
    if (pretty?.[1]) return pretty[1];
  }
  return osVersion();
}

export async function platformCheck(cwd: string, options: PlatformCheckOptions): Promise<boolean> {
  const root = await repoRoot(cwd);
  const sha = await headSha(root);
  const results: StepResult[] = [];
  const background: Background[] = [];
  const dirty = (await execa("git", ["status", "--porcelain"], { cwd: root })).stdout.trim();
  let worktree = "";
  let ports: Ports | null = null;
  let failed = false;
  let terminals = "";

  const run = (command: string, args: string[], dir: string, env: NodeJS.ProcessEnv = {}) =>
    execa(command, args, { cwd: dir, stdio: "inherit", env: { CI: "1", ...env } });

  const steps: Record<StepId, () => Promise<string | { warn: string }>> = {
    tools: async () => {
      const [major = 0, minor = 0] = process.versions.node.split(".").map(Number);
      if (major < 22 || (major === 22 && minor < 13)) {
        throw new Error(`Node ${process.versions.node}; chainsaw needs 22.13 or later`);
      }
      const docker = await execa("docker", ["info", "--format", "{{.ServerVersion}}"], {
        reject: false,
      });
      if (docker.exitCode !== 0) {
        const start =
          process.platform === "linux" ? "sudo systemctl start docker" : "start Docker Desktop";
        throw new Error(`Docker isn't running (${start}): ${docker.stderr.split("\n")[0] ?? ""}`);
      }
      const mux = await terminalMultiplexer();
      terminals = mux.found ? mux.program : `none (${mux.install})`;
      const gh = await output("gh", ["--version"]);
      const missing = [
        ...(mux.found
          ? []
          : [`${mux.program} (${mux.install}): the Assistant falls back to plain shells`]),
        ...(gh === "missing"
          ? ["gh: the Assistant's GitHub step can't make the app's repository"]
          : []),
      ];
      const summary = `Node ${process.versions.node}, pnpm ${await output("pnpm", ["-v"])}, Docker ${docker.stdout.trim()}`;
      return missing.length === 0
        ? `${summary}, ${mux.program}, gh`
        : { warn: `${summary}; missing ${missing.join("; ")}` };
    },
    worktree: async () => {
      worktree = await mkdtemp(join(tmpdir(), `chainsaw-platform-${sha.slice(0, 8)}-`));
      await addWorktree(root, worktree, sha);
      return dirty ? { warn: `${worktree} (your uncommitted changes aren't included)` } : worktree;
    },
    install: async () => {
      await run("pnpm", ["install", "--frozen-lockfile"], worktree);
      return "";
    },
    format: async () => {
      await run("pnpm", ["exec", "prettier", "--check", "."], worktree);
      return "";
    },
    check: async () => {
      // --force: a cached pass from another machine proves nothing about this one.
      await run("pnpm", ["exec", "turbo", "run", "lint", "typecheck", "test", "--force"], worktree);
      return "";
    },
    bootstrap: async () => {
      // Your checkout's .env may predate the port registry: claim its ports before picking new ones.
      await registerExisting(root);
      await run("pnpm", ["bootstrap"], worktree);
      const mine = composeProject(root);
      if (mine && composeProject(worktree) === mine) {
        throw new Error(`the check's Docker project is your checkout's (${mine}); stopping`);
      }
      ports = portsOf(readFileSync(join(worktree, ".env"), "utf8"));
      return `API :${String(ports.PORT)}, Metro :${String(ports.RCT_METRO_PORT)}, Postgres :${String(ports.POSTGRES_PORT)}`;
    },
    ports: async () => {
      const clashes = overlaps(await readRegistry(), worktree, needPorts());
      if (clashes.length > 0) throw new Error(clashes.join("; "));
      return "no overlap";
    },
    skills: () => {
      const dir = join(worktree, ".claude", "skills");
      const names = existsSync(dir) ? readdirSync(dir) : [];
      const broken = names.filter((name) => !existsSync(join(dir, name, "SKILL.md")));
      if (names.length === 0) throw new Error(".claude/skills is empty");
      if (broken.length > 0) throw new Error(`links without a SKILL.md: ${broken.join(", ")}`);
      return Promise.resolve(`${String(names.length)} skills`);
    },
    doctor: async () => {
      const result = await execa("pnpm", ["chainsaw", "doctor"], {
        cwd: worktree,
        stdio: "inherit",
        reject: false,
      });
      // 1 = template placeholders still to fill in, which is expected here.
      if (result.exitCode !== 0 && result.exitCode !== 1) {
        throw new Error(`exited ${String(result.exitCode)}`);
      }
      return "";
    },
    "search-terms": async () => {
      const out = join(worktree, ".chainsaw", "platform-search-terms");
      const fixture = join("tools", "chainsaw", "src", "search-console", "fixtures", "export.zip");
      await execa("pnpm", ["chainsaw", "search-terms", "--csv", fixture, "--out", out], {
        cwd: worktree,
        stdio: "inherit",
      });
      if (!existsSync(join(out, "docs", "app", "search-terms.md"))) {
        throw new Error("no docs/app/search-terms.md written");
      }
      return "";
    },
    keychain: async () => {
      const result = await execa("pnpm", ["chainsaw", "keys", "keychain-test"], {
        cwd: worktree,
        stdio: "inherit",
        reject: false,
      });
      // 1 = no keychain (headless Linux): the identity falls back to an owner-only file.
      if (result.exitCode === 1) return { warn: "no keychain: owner-only file fallback" };
      if (result.exitCode !== 0) throw new Error(`exited ${String(result.exitCode)}`);
      return "";
    },
    api: async () => {
      const p = needPorts();
      const api = join(worktree, "apps", "api");
      const env = join(worktree, ".env");
      for (const [name, entry] of [
        ["api", "src/server.ts"],
        ["worker", "src/worker.ts"],
      ] as const) {
        background.push(
          startBackground(name, process.execPath, [`--env-file=${env}`, "--import", "tsx", entry], {
            cwd: api,
          }),
        );
      }
      await waitForUrl(`http://localhost:${String(p.PORT)}/health`);
      return `http://localhost:${String(p.PORT)}/health`;
    },
    "web-e2e": async () => {
      const p = needPorts();
      const app = join(worktree, "apps", "app");
      const apiUrl = `http://localhost:${String(p.PORT)}`;
      await run("pnpm", ["export:web"], app, { API_URL: apiUrl, EXPO_PUBLIC_API_URL: apiUrl });
      // Served on the Metro port: that's the origin the API allows (WEB_ORIGINS in .env).
      const web = startBackground(
        "web",
        "pnpm",
        ["exec", "expo", "serve", "--port", String(p.RCT_METRO_PORT)],
        {
          cwd: app,
        },
      );
      background.push(web);
      await waitForUrl(`http://localhost:${String(p.RCT_METRO_PORT)}/`);
      await installBrowser(app);
      await run("pnpm", ["exec", "playwright", "test", "--trace", "off"], app, {
        E2E_BASE_URL: `http://localhost:${String(p.RCT_METRO_PORT)}`,
        MAILPIT_URL: `http://localhost:${String(p.MAILPIT_UI_PORT)}/api/v1`,
      });
      await web.stop();
      return "";
    },
    "admin-e2e": async () => {
      // The config starts the admin's Vite server on this project's ADMIN_PORT, against its API.
      const dir = join(worktree, "apps", "admin");
      await installBrowser(dir);
      await run("pnpm", ["test:e2e", "--trace", "off"], dir);
      return `:${String(needPorts().ADMIN_PORT)}`;
    },
    "site-e2e": async () => {
      const dir = join(worktree, "apps", "site");
      await run("pnpm", ["site:up"], worktree);
      await installBrowser(dir);
      await run("pnpm", ["test:e2e", "--trace", "off"], dir);
      return `:${String(needPorts().SITE_PORT)}`;
    },
    desktop: async () => {
      // A debug build of this machine's direct channel, against this project's API (from its .env).
      const dir = join(worktree, "apps", "desktop");
      await run("pnpm", ["build", "--debug", "--no-bundle"], dir, { APP_VARIANT: "development" });
      if (process.platform !== "win32") {
        return {
          warn: "built; sign in inside it by hand (manual check 10): only WebView2 can be driven",
        };
      }
      await run("pnpm", ["test:e2e"], dir, {
        MAILPIT_URL: `http://localhost:${String(needPorts().MAILPIT_UI_PORT)}/api/v1`,
      });
      return "signed in and out inside the app";
    },
    metro: async () => {
      const p = needPorts();
      const metro = startBackground("metro", "pnpm", ["dev"], {
        cwd: join(worktree, "apps", "app"),
        env: { CI: "1" },
      });
      background.push(metro);
      await waitForUrl(`http://localhost:${String(p.RCT_METRO_PORT)}/status`, {
        accept: (body) => body.includes("packager-status:running"),
      });
      await metro.stop();
      return `:${String(p.RCT_METRO_PORT)}`;
    },
    assistant: async () => {
      const dir = join(worktree, "apps", "assistant");
      await installBrowser(dir);
      await run("pnpm", ["test:e2e", "--trace", "off"], dir);
      return terminals.startsWith("none")
        ? { warn: `terminals were plain shells: ${terminals}` }
        : `terminals on ${terminals}`;
    },
    cleanup: async () => {
      await cleanup();
      return options.keep ? `kept ${worktree}` : "";
    },
  };

  function needPorts(): Ports {
    if (!ports) throw new Error("no ports: bootstrap didn't run");
    return ports;
  }

  async function installBrowser(dir: string): Promise<void> {
    // PLAYWRIGHT_CHROMIUM_PATH: use a Chromium that's already installed (both configs read it).
    if (!process.env.PLAYWRIGHT_CHROMIUM_PATH) {
      await run("pnpm", ["exec", "playwright", "install", "chromium"], dir);
    }
  }

  let cleaned = false;
  async function cleanup(): Promise<void> {
    if (cleaned) return;
    cleaned = true;
    for (const process of background.reverse()) await process.stop();
    if (!worktree) return;
    const project = composeProject(worktree);
    // Never remove volumes of a Docker project that isn't the check's own (your dev database).
    if (project && project !== composeProject(root)) {
      await execa(
        "docker",
        [
          "compose",
          "-p",
          project,
          "--env-file",
          ".env",
          "-f",
          "infra/docker-compose.yml",
          // Profiles, so the marketing site's containers and volumes go too.
          "--profile",
          "site",
          "--profile",
          "site-cli",
          "down",
          "-v",
        ],
        { cwd: worktree, stdio: "inherit", reject: false },
      );
    }
    await unregisterPorts(worktree);
    if (!options.keep) await removeWorktree(root, worktree);
  }

  console.log(`\nchainsaw platform check: ${platformName()} at ${sha.slice(0, 8)}`);
  try {
    for (const step of PLATFORM_STEPS) {
      if (failed && step.id !== "cleanup") {
        results.push({ id: step.id, status: "skip", note: "", seconds: 0 });
        continue;
      }
      console.log(`\n▶ ${step.id}: ${step.title}`);
      const started = Date.now();
      let status: Status = "pass";
      let note = "";
      try {
        const outcome = await steps[step.id]();
        if (typeof outcome === "string") note = outcome;
        else {
          status = "warn";
          note = outcome.warn;
        }
      } catch (error) {
        status = "fail";
        note = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
        failed = true;
      }
      results.push({ id: step.id, status, note, seconds: (Date.now() - started) / 1000 });
    }
  } finally {
    await cleanup();
  }

  const icon: Record<Status, string> = { pass: "✔", warn: "⚠", fail: "✖", skip: "·" };
  console.log(`\nResults for ${platformName()} at ${sha.slice(0, 8)}:`);
  for (const r of results) {
    const time = r.seconds > 0 ? ` (${r.seconds.toFixed(0)}s)` : "";
    console.log(`  ${icon[r.status]} ${r.id}${time}${r.note ? `: ${r.note}` : ""}`);
  }

  const firstFailure = results.find((r) => r.status === "fail");
  const warnings = results.filter((r) => r.status === "warn").map((r) => r.id);
  const result = firstFailure
    ? `❌ failed at \`${firstFailure.id}\``
    : warnings.length > 0
      ? `⚠️ passed, warnings: ${warnings.map((w) => `\`${w}\``).join(", ")}`
      : "✅ passed";
  if (options.record) {
    const docPath = join(root, "docs", "PLATFORMS.md");
    const cells = [
      platformName(),
      result,
      `\`${sha.slice(0, 8)}\`${dirty ? " + local changes" : ""}`,
      new Date().toISOString().slice(0, 10),
      await osDescription(),
      `Node ${process.versions.node}, pnpm ${await output("pnpm", ["-v"])}`,
      terminals || "?",
    ];
    writeFileSync(docPath, recordResult(readFileSync(docPath, "utf8"), cells));
    console.log(
      `\nRecorded in docs/PLATFORMS.md: commit it so everyone sees this machine's result.`,
    );
  }
  return !firstFailure;
}
