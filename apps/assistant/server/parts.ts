// Everything the owner runs on this computer, as buttons in the Run step (docs/adr/0037). Each
// button runs chainsaw's own scripts in the background; nobody types a command.
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { spawn } from "node:child_process";
import which from "which";
import { SEARCH_PART, type SearchDays } from "../shared/api.ts";
import {
  answers,
  listening,
  type ActionSpec,
  type PartSpec,
  type Ports,
  type Step,
} from "./run.ts";
import { hasKey, savedExport } from "./search-console.ts";
import { phoneParts, type PhoneDeps } from "./phone-parts.ts";

/** Ports when .env doesn't say (the same as .env.example). */
export const DEFAULT_PORTS: Ports = {
  PORT: "3000",
  POSTGRES_PORT: "5432",
  MAILPIT_UI_PORT: "8025",
  RCT_METRO_PORT: "8081",
  ADMIN_PORT: "5180",
  SITE_PORT: "8090",
};

const local = (port: string | undefined, path = "") => `http://localhost:${port ?? ""}${path}`;
const pnpm = (label: string, ...args: string[]): Step => ({ label, command: "pnpm", args });

/** Whether a program is installed, remembered for a minute (the page asks every few seconds). */
const seen = new Map<string, { found: boolean; at: number }>();
async function installed(program: string): Promise<boolean> {
  const hit = seen.get(program);
  if (hit && Date.now() - hit.at < 60_000) return hit.found;
  const found = Boolean(await which(program, { nothrow: true }));
  seen.set(program, { found, at: Date.now() });
  return found;
}

const needsDocker = async () =>
  (await installed("docker"))
    ? null
    : "Needs Docker Desktop: install it from docker.com/products/docker-desktop, start it, then reload this page.";

/** The newest installer the desktop build made, if any. */
export function newestInstaller(root: string): string | null {
  const bundle = join(root, "apps", "desktop", "src-tauri", "target", "release", "bundle");
  let newest: { path: string; at: number } | null = null;
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = statSync(path);
      if (stat.isDirectory()) {
        // A .app is a folder on macOS; the .dmg beside it is the installer.
        if (!name.endsWith(".app")) walk(path);
      } else if (/\.(exe|msi|dmg|AppImage|deb|rpm)$/.test(name)) {
        if (!newest || stat.mtimeMs > newest.at) newest = { path, at: stat.mtimeMs };
      }
    }
  };
  walk(bundle);
  return (newest as { path: string } | null)?.path ?? null;
}

/** Shows a file in Explorer / Finder / the file manager. */
function reveal(path: string): Promise<void> {
  const [command, args] =
    process.platform === "win32"
      ? ["explorer.exe", [`/select,${path}`]]
      : process.platform === "darwin"
        ? ["open", ["-R", path]]
        : ["xdg-open", [dirname(path)]];
  spawn(command, args, { detached: true, stdio: "ignore", windowsHide: false }).unref();
  return Promise.resolve();
}

/** The Search terms step's button (docs/adr/0038); the step shows it, not the Run step. */
export function searchPart(root: string): PartSpec {
  const fetchFor = (days: SearchDays): ActionSpec => ({
    label: "Get search terms",
    primary: days === 90,
    when: "any",
    available: () => hasKey(root),
    done: "Your search terms are ready below.",
    steps: () => [
      pnpm(
        `Reading ${String(days)} days of Google's search data`,
        "chainsaw",
        "search-terms",
        "--days",
        String(days),
      ),
    ],
  });
  return {
    id: SEARCH_PART,
    kind: "task",
    title: "Search terms",
    description: "The Google searches that bring people to your website.",
    actions: {
      d28: fetchFor(28),
      d90: fetchFor(90),
      d180: fetchFor(180),
      fromCsv: {
        label: "Read the export",
        when: "any",
        available: () => savedExport(root) !== null,
        done: "Your search terms are ready below.",
        steps: () => [
          pnpm(
            "Reading the Search Console export",
            "chainsaw",
            "search-terms",
            "--csv",
            savedExport(root) ?? "",
          ),
        ],
      },
    },
  };
}

/** The Run step's parts; with `phone`, the tunnel and "On your phone" after the app (docs/adr/0044). */
export function parts(root: string, phone?: PhoneDeps): PartSpec[] {
  const hasEnv = () => existsSync(join(root, ".env"));
  const onPhone = phone ? phoneParts(phone) : null;
  const all: PartSpec[] = [
    {
      id: "services",
      kind: "service",
      title: "Database and test mailbox",
      description:
        "Postgres holds the app's data. The test mailbox catches every email the app sends on this computer, sign-in codes included, so nothing reaches real people.",
      unavailable: needsDocker,
      isUp: async (env) =>
        (await listening(Number(env.POSTGRES_PORT))) &&
        (await answers(local(env.MAILPIT_UI_PORT, "/api/v1/info"))),
      links: (env) => [
        {
          label: "Open the test mailbox",
          url: local(env.MAILPIT_UI_PORT),
          note: "Sign-in codes arrive here.",
        },
      ],
      actions: {
        start: {
          label: "Start",
          primary: true,
          when: "start",
          // The first time: this project's own ports, secrets and sample data (chainsaw setup).
          steps: () =>
            hasEnv()
              ? [
                  pnpm("Starting the database and test mailbox", "services:up"),
                  pnpm("Updating the database tables", "db:migrate"),
                ]
              : [pnpm("Setting up this computer for the first time", "bootstrap")],
        },
        stop: {
          label: "Stop",
          when: "stop",
          steps: () => [pnpm("Stopping the database and test mailbox", "services:down")],
        },
        reset: {
          label: "Reset sample data",
          when: "any",
          available: hasEnv,
          needs: ["services"],
          steps: () => [
            pnpm("Emptying this computer's database", "db:reset"),
            pnpm("Adding the sample users", "db:seed"),
          ],
        },
      },
    },
    {
      id: "dev",
      kind: "service",
      title: "App, server and admin",
      description:
        "The app in your browser, the API server behind it and the admin dashboard. Code changes show up as you save.",
      isUp: async (env) =>
        (await answers(local(env.PORT, "/health"))) &&
        (await answers(local(env.RCT_METRO_PORT))) &&
        (await answers(local(env.ADMIN_PORT))),
      links: (env) => [
        { label: "Open the app", url: local(env.RCT_METRO_PORT) },
        {
          label: "Open the admin",
          url: local(env.ADMIN_PORT),
          note: "Sign in as admin@example.com; the code is in the test mailbox.",
        },
      ],
      actions: {
        start: {
          label: "Start",
          primary: true,
          when: "start",
          needs: ["services"],
          steps: () => [
            {
              label: "Starting the app, server and admin",
              command: "pnpm",
              args: ["dev"],
              // While the tunnel is open: the addresses the phone is sent to.
              env: onPhone?.tunnel.env() ?? {},
              long: true,
            },
          ],
        },
        stop: { label: "Stop", when: "stop", steps: () => [] },
      },
    },
    {
      id: "site",
      kind: "service",
      title: "Marketing website",
      description:
        "Your WordPress website, with a link to every place people can get the app and the download page.",
      unavailable: needsDocker,
      isUp: (env) => answers(local(env.SITE_PORT)),
      links: (env) => [
        { label: "Open the website", url: local(env.SITE_PORT) },
        {
          label: "Edit the website",
          url: local(env.SITE_PORT, "/wp-admin"),
          note: "Sign in as admin, password admin (only on this computer).",
        },
      ],
      actions: {
        start: {
          label: "Start",
          primary: true,
          when: "start",
          steps: () => [pnpm("Starting WordPress and setting up its pages", "site:up")],
        },
        stop: {
          label: "Stop",
          when: "stop",
          steps: () => [pnpm("Stopping WordPress", "site:down")],
        },
      },
    },
    {
      id: "desktop",
      kind: "service",
      title: "Desktop app",
      description:
        "The app in its own Mac or Windows window. Building the installer makes the file people download from your website.",
      unavailable: async () =>
        (await installed("cargo"))
          ? null
          : "Needs Rust, which builds the desktop app: install it from rustup.rs, then restart the Assistant.",
      actions: {
        start: {
          label: "Open the desktop app",
          primary: true,
          when: "start",
          needs: ["dev"],
          steps: () => [
            {
              label: "Building and opening the desktop app (the first time takes a few minutes)",
              command: "pnpm",
              args: ["--filter", "@chainsaw/desktop", "dev"],
              long: true,
              // Cargo's line when it launches the built app.
              ready: /Running `[^`]*desktop/,
            },
          ],
        },
        stop: { label: "Close the desktop app", when: "stop", steps: () => [] },
        build: {
          label: "Build the installer",
          when: "any",
          done: "The installer is ready: press Show the installer to find it.",
          steps: () => [
            pnpm(
              "Building the installer (about ten minutes the first time)",
              "--filter",
              "@chainsaw/desktop",
              "build",
            ),
          ],
        },
        reveal: {
          label: "Show the installer",
          when: "any",
          available: () => newestInstaller(root) !== null,
          steps: () => [
            {
              label: "Showing the installer",
              run: () => {
                const path = newestInstaller(root);
                return path ? reveal(path) : Promise.resolve();
              },
            },
          ],
        },
      },
    },
    {
      id: "checks",
      kind: "task",
      title: "Checks",
      description:
        "Run every automatic check: code style, types and tests. Or check that everything chainsaw sets up works on this computer, which takes longer and records the result.",
      actions: {
        check: {
          label: "Check everything",
          primary: true,
          when: "any",
          steps: () => [pnpm("Running every check", "check")],
        },
        doctor: {
          label: "What still needs doing",
          when: "any",
          steps: () => [
            {
              ...pnpm("Looking for what still needs doing", "chainsaw", "doctor"),
              findings: "These still need doing before the app can ship:",
            },
          ],
        },
        platform: {
          label: "Check this computer",
          when: "any",
          steps: () => [
            pnpm("Checking everything works on this computer", "chainsaw", "platform-check"),
          ],
        },
      },
    },
    searchPart(root),
    {
      id: "updates",
      kind: "task",
      title: "chainsaw updates",
      description:
        "Bring in the latest chainsaw improvements, then install and check them. If your app changed the same lines, it stops and says which, so your agent can sort them out.",
      actions: {
        update: {
          label: "Get chainsaw updates",
          primary: true,
          when: "any",
          steps: () => [pnpm("Getting chainsaw updates", "chainsaw", "update")],
        },
      },
    },
  ];
  if (!onPhone) return all;
  const after = all.findIndex((p) => p.id === "dev") + 1;
  return [...all.slice(0, after), ...onPhone.parts, ...all.slice(after)];
}
