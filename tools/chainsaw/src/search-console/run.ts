// `chainsaw search-terms`: what the Assistant's Get search terms button runs (docs/adr/0038).
// Prints progress for the runner's log; never prints the key.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AppConfig } from "@chainsaw/config";
import { analyse } from "./analyse.ts";
import { readExport } from "./csv.ts";
import {
  createSearchConsole,
  SearchConsoleError,
  type QueryRequest,
  type Row,
  type SearchConsole,
} from "./client.ts";
import { readKey } from "./key.ts";
import { toMarkdown } from "./markdown.ts";
import { ADD_PROPERTY_URL, chooseProperty } from "./property.ts";
import { REPORT_JSON, REPORT_MD, type SearchTermsReport } from "./report.ts";

export const DAY_CHOICES = [28, 90, 180] as const;
export type Days = (typeof DAY_CHOICES)[number];

export type SearchTermsOptions = {
  root: string;
  days: Days;
  /** A Search Console export (zip or Queries.csv) instead of the API. */
  csv?: string;
  /** Where .chainsaw/ and docs/app/ are written; defaults to root. */
  outDir?: string;
  client?: SearchConsole;
  /** The service account's email, for the "add it as a user" message (read from the key otherwise). */
  clientEmail?: string;
  /** App name and site domain; read from chainsaw.config.ts otherwise. */
  config?: { name: string; domain: string };
  today?: Date;
  log?: (line: string) => void;
};

const DAY_MS = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Search Console's dates are Pacific time; "final" data stops about three days back. */
export function windowFor(days: number, now: Date) {
  const pacificToday = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const end = Date.parse(`${pacificToday}T00:00:00Z`) - 3 * DAY_MS;
  const start = end - (days - 1) * DAY_MS;
  return {
    start: iso(start),
    end: iso(end),
    days,
    previous: { start: iso(start - days * DAY_MS), end: iso(start - DAY_MS) },
  };
}

async function loadConfig(root: string): Promise<{ name: string; domain: string }> {
  const { default: app } = (await import(pathToFileURL(join(root, "chainsaw.config.ts")).href)) as {
    default: AppConfig;
  };
  return { name: app.name, domain: app.domains.site };
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? "" : "s"}`;

export async function searchTerms(options: SearchTermsOptions): Promise<SearchTermsReport> {
  const log =
    options.log ??
    ((line: string) => {
      console.log(line);
    });
  const config = options.config ?? (await loadConfig(options.root));
  const window = windowFor(options.days, options.today ?? new Date());
  const generatedAt = (options.today ?? new Date()).toISOString();

  let report: SearchTermsReport;
  if (options.csv) {
    log("Reading the Search Console export…");
    const rows = readExport(new Uint8Array(await readFile(options.csv)), options.csv);
    report = analyse(
      {
        byQuery: rows,
        byQueryPage: null,
        previous: null,
        branded: null,
        ai: null,
        appName: config.name,
      },
      {
        generatedAt,
        source: "csv",
        property: null,
        window: { start: "", end: "", days: options.days },
      },
    );
    report.notes.push(
      "From an export: the dates are the ones chosen in Search Console, and pages and trends aren't included.",
    );
  } else {
    let client = options.client;
    let email = options.clientEmail;
    if (!client) {
      const key = await readKey(options.root);
      if (!key) {
        throw new Error(
          "No Search Console key yet. Connect one in the Assistant's Search terms step.",
        );
      }
      client = createSearchConsole(key);
      email ??= key.client_email;
    }
    log(`Finding ${config.domain} in Search Console…`);
    const property = chooseProperty(await client.listSites(), config.domain);
    if (!property) {
      throw new SearchConsoleError(
        "no-access",
        `${email ?? "The service account"} can't see ${config.domain} in Search Console yet. Add it as a user of the site's property (Restricted is enough), or add the property first.`,
        ADD_PROPERTY_URL,
      );
    }
    const site = property.siteUrl;
    const base = { startDate: window.start, endDate: window.end };
    const steps: { label: string; request: QueryRequest; optional?: string }[] = [
      { label: "search terms", request: { ...base, dimensions: ["query"] } },
      { label: "pages for each term", request: { ...base, dimensions: ["query", "page"] } },
      {
        label: "the period before, for trends",
        request: {
          startDate: window.previous.start,
          endDate: window.previous.end,
          dimensions: ["query"],
        },
      },
      {
        label: "which searches are for your brand",
        request: { ...base, dimensions: ["query", "brandedClassification"] },
        optional: "Google wouldn't say which searches are for your brand",
      },
      {
        label: "Google's AI features",
        request: { ...base, dimensions: [], scope: "generativeAi" },
        optional: "Google wouldn't give figures for its AI features",
      },
    ];
    const results: (Row[] | null)[] = [];
    const notes: string[] = [];
    for (const [i, step] of steps.entries()) {
      log(`Reading ${step.label} for ${site} (${String(i + 1)} of ${String(steps.length)})…`);
      try {
        results.push(await client.query(site, step.request));
      } catch (error) {
        if (step.optional && error instanceof SearchConsoleError && error.code === "other") {
          results.push(null);
          notes.push(`${step.optional} for this site (${error.message})`);
        } else throw error;
      }
    }
    const [byQuery, byQueryPage, previous, branded, ai] = results;
    report = analyse(
      {
        byQuery: byQuery ?? [],
        byQueryPage: byQueryPage ?? null,
        previous: previous ?? null,
        branded: branded ?? null,
        ai: ai ?? null,
        appName: config.name,
      },
      {
        generatedAt,
        source: "api",
        property: site,
        window: { start: window.start, end: window.end, days: options.days },
      },
    );
    report.notes.push(...notes);
  }

  const out = options.outDir ?? options.root;
  for (const [path, text] of [
    [REPORT_JSON, `${JSON.stringify(report, null, 2)}\n`],
    [REPORT_MD, toMarkdown(report)],
  ] as const) {
    await mkdir(dirname(join(out, path)), { recursive: true });
    await writeFile(join(out, path), text);
  }
  log(
    `Found ${plural(report.ideas.length, "idea")} from ${plural(report.terms.length + report.branded.length, "search term")}.`,
  );
  return report;
}
