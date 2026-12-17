// The Assistant's steps and the checks that decide when each is done (docs/adr/0027).
// A step is never done because someone clicked a button; skipping is a separate, explicit choice.
import { access, readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { join } from "node:path";
import type { AppConfig } from "@chainsaw/config/app";
import type { ConfigResponse, StepId, StepStatus } from "../shared/api.ts";
import { REPORT_JSON } from "@chainsaw/cli/search-console/report";
import { DETAILS_FIELDS } from "../shared/api.ts";
import { githubReasons } from "./github.ts";
import type { KeysStep } from "./keys.ts";
import { DEFAULT_PORTS } from "./parts.ts";
import { answers } from "./run.ts";
import { lookReasons } from "./look.ts";
import { provisionReasons } from "./provision.ts";
import { serversReasons } from "./servers.ts";

export const STEPS: { id: StepId; title: string; built: boolean }[] = [
  { id: "details", title: "Details", built: true },
  { id: "github", title: "GitHub", built: true },
  { id: "idea", title: "Idea", built: true },
  { id: "look", title: "Look", built: true },
  { id: "accounts", title: "Accounts", built: true },
  { id: "keys", title: "Keys", built: true },
  { id: "servers", title: "Servers", built: true },
  { id: "run", title: "Run on this computer", built: true },
  { id: "provision", title: "Provision", built: true },
  { id: "ship", title: "Ship", built: false },
  { id: "search", title: "Search terms", built: true },
];

const DETAILS = new Set<keyof AppConfig>(DETAILS_FIELDS);

function detailsReasons(config: ConfigResponse): string[] {
  if (!config.ok) return [config.error, ...config.issues.map((i) => `${i.path}: ${i.message}`)];
  return config.placeholders.filter((p) => DETAILS.has(p.field)).map((p) => p.message);
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export const SPEC_FILE = "docs/SPEC.md";

async function ideaReasons(root: string): Promise<string[]> {
  return (await exists(join(root, SPEC_FILE)))
    ? []
    : [`${SPEC_FILE} doesn't exist yet: your agent writes it with you.`];
}

/** Done once there's a report (from Google or an export). */
async function searchReasons(root: string): Promise<string[]> {
  return (await exists(join(root, REPORT_JSON)))
    ? []
    : ["No search terms yet: connect Search Console, then press Get search terms."];
}

/** Done once the app's server answers on this computer. */
async function runReasons(root: string): Promise<string[]> {
  const env: NodeJS.Dict<string> = await readFile(join(root, ".env"), "utf8").then(
    (text) => parseEnv(text),
    () => ({}),
  );
  const port = env.PORT ?? DEFAULT_PORTS.PORT ?? "3000";
  return (await answers(`http://localhost:${port}/health`))
    ? []
    : ["The app isn't running yet: press Start on the app, server and admin."];
}

export async function stepStatuses(
  root: string,
  config: ConfigResponse,
  skipped: readonly string[],
  templateRepo: string,
  keys: Pick<KeysStep, "accountReasons" | "keyReasons">,
): Promise<StepStatus[]> {
  const reasons: Partial<Record<StepId, string[]>> = {
    details: detailsReasons(config),
    github: await githubReasons(root, templateRepo),
    idea: await ideaReasons(root),
    look: await lookReasons(root),
    accounts: await keys.accountReasons(),
    keys: await keys.keyReasons(),
    servers: await serversReasons(root),
    run: await runReasons(root),
    provision: await provisionReasons(root),
    search: await searchReasons(root),
  };
  return STEPS.map(({ id, title, built }) => {
    if (!built) return { id, title, status: "coming", reasons: ["Coming next."] };
    const why = reasons[id] ?? [];
    const done = why.length === 0 || skipped.includes(id);
    return { id, title, status: done ? "done" : "todo", reasons: done ? [] : why };
  });
}

/** What the Idea step hands to the agent: kickoff, starting at its first step. */
export function ideaPrompt(config: AppConfig): string {
  return [
    `/chainsaw-kickoff`,
    `Details are saved in chainsaw.config.ts (${config.name}: ${config.description}).`,
    `Start at step 1, grilling the idea, then write ${SPEC_FILE}.`,
  ].join(" ");
}
