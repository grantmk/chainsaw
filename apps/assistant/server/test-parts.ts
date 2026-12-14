// Stand-in parts for the Run step's tests: real processes (server/fixtures/fake-part.ts), no Docker.
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEARCH_PART } from "../shared/api.ts";
import { hasKey } from "./search-console.ts";
import { phoneParts } from "./phone-parts.ts";
import { answers, type PartSpec, type Step } from "./run.ts";

const fixture = fileURLToPath(new URL("fixtures/fake-part.ts", import.meta.url));
const node = (label: string, ...args: string[]): Step => ({
  label,
  command: process.execPath,
  args: [fixture, ...args],
});

export function fakeParts(port: number): PartSpec[] {
  const url = `http://127.0.0.1:${String(port)}/`;
  return [
    {
      id: "server",
      kind: "service",
      title: "Pretend server",
      description: "Answers on a port until it's stopped.",
      isUp: () => answers(url),
      links: () => [{ label: "Open the pretend server", url, note: "It says ok." }],
      actions: {
        start: {
          label: "Start",
          primary: true,
          when: "start",
          steps: () => [
            node("Getting ready"),
            { ...node("Starting the pretend server", "serve", String(port)), long: true },
          ],
        },
        stop: { label: "Stop", when: "stop", steps: () => [] },
      },
    },
    {
      id: "window",
      kind: "service",
      title: "Pretend window",
      description: "Up once it prints its ready line.",
      actions: {
        start: {
          label: "Open",
          when: "start",
          steps: () => [
            { ...node("Opening", "window"), long: true, ready: /Running `[^`]*desktop/ },
          ],
        },
        stop: { label: "Close", when: "stop", steps: () => [] },
      },
    },
    {
      id: "needy",
      kind: "task",
      title: "Needs the server",
      description: "Starts the pretend server first.",
      actions: {
        go: {
          label: "Go",
          when: "any",
          needs: ["server"],
          done: "Done it.",
          steps: () => [node("Doing it")],
        },
      },
    },
    (() => {
      let looks = 0;
      return {
        id: "hinted",
        kind: "task" as const,
        title: "Says what to do",
        description: "Its hint is worked out each time.",
        refresh: () => {
          looks += 1;
          return Promise.resolve();
        },
        hint: () => `Looked at ${String(looks)} ${looks === 1 ? "time" : "times"}.`,
        actions: {},
      };
    })(),
    {
      id: "todo",
      kind: "task",
      title: "Finds things",
      description: "Exits non-zero to list what it found.",
      actions: {
        run: {
          label: "Look",
          when: "any",
          steps: () => [{ ...node("Looking", "fail"), findings: "It found these:" }],
        },
      },
    },
    {
      id: "broken",
      kind: "task",
      title: "Always fails",
      description: "Shows how a failure looks.",
      actions: {
        run: { label: "Try it", primary: true, when: "any", steps: () => [node("Trying", "fail")] },
      },
    },
  ];
}

const report = fileURLToPath(new URL("fixtures/search-terms.json", import.meta.url));

/** The Search terms button without Google: writes the sample report after a moment. */
export function fakeSearchPart(root: string): PartSpec {
  const write: Step = {
    label: "Reading Google's search data",
    run: async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
      await mkdir(join(root, ".chainsaw"), { recursive: true });
      await copyFile(report, join(root, ".chainsaw", "search-terms.json"));
    },
  };
  const action = {
    label: "Get search terms",
    when: "any" as const,
    available: () => hasKey(root),
    done: "Your search terms are ready below.",
    steps: () => [write],
  };
  return {
    id: SEARCH_PART,
    kind: "task",
    title: "Search terms",
    description: "Stand-in.",
    actions: {
      d28: action,
      d90: action,
      d180: action,
      fromCsv: { ...action, available: () => true },
    },
  };
}

/**
 * The phone and tunnel cards with a pretend Pixel 8 plugged in and a pretend tunnel (it needs the
 * pretend server, standing in for the app's dev servers).
 */
export function fakePhoneParts(): PartSpec[] {
  return phoneParts({
    app: () => Promise.resolve({ name: "My App", scheme: "myapp", domain: "example.com" }),
    devTunnel: () =>
      Promise.resolve({
        token: "e2e-run-token",
        metroUrl: "https://dev.example.com",
        apiUrl: "https://dev-api.example.com",
      }),
    cloudflared: () => Promise.resolve({ command: process.execPath, args: [fixture, "tunnel"] }),
    restart: () => Promise.resolve(),
    exec: (_file, args) =>
      Promise.resolve(
        args[0] === "devices"
          ? "List of devices attached\nR5CT1 device usb:1-1 model:Pixel_8 transport_id:3\n"
          : "",
      ),
    tools: () => ({
      studio: true,
      sdk: "/sdk",
      adb: "/sdk/platform-tools/adb",
      javaHome: "/studio/jbr",
    }),
    wifi: () => "192.168.1.20",
    devPart: "server",
  }).parts;
}
