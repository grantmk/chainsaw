// Turns Search Console rows into the "Write about these" list (docs/adr/0036, 0038).
// Pure: no network, no files. The thresholds below are the decisions; tune them here.
import type { Row } from "./client.ts";
import {
  IDEA_KINDS,
  type Idea,
  type IdeaKind,
  type SearchTermsReport,
  type Term,
} from "./report.ts";

export type AnalysisInput = {
  /** dimensions [query] */
  byQuery: Row[];
  /** dimensions [query, page]; null from a CSV export */
  byQueryPage: Row[] | null;
  /** dimensions [query] for the window before; null when not fetched */
  previous: Row[] | null;
  /** dimensions [query, brandedClassification]; [] or null when Google doesn't classify the site */
  branded: Row[] | null;
  /** scope generativeAi, no dimensions; null when not available */
  ai: Row[] | null;
  appName: string;
};

const MAX_IDEAS = 50;

/** Rough click-through rates by position, used until a position has 5 of the site's own terms. */
const DEFAULT_CTR: Record<string, number> = {
  "1": 0.25,
  "2": 0.15,
  "3": 0.1,
  "4-5": 0.06,
  "6-10": 0.03,
  "11-20": 0.01,
  "21+": 0.005,
};
const SELF_CALIBRATE_MIN = 5;

function bucket(position: number): string {
  const p = Math.max(1, Math.round(position));
  if (p <= 3) return String(p);
  if (p <= 5) return "4-5";
  if (p <= 10) return "6-10";
  if (p <= 20) return "11-20";
  return "21+";
}

/**
 * What CTR a term at this position usually gets: the site's own (clicks over impressions, across
 * its terms there), or a rough default. Pass only terms with real impressions: searches seen once
 * and never clicked would drag it to zero.
 */
export function expectedCtr(position: number, own: Term[]): number {
  const b = bucket(position);
  const fallback = DEFAULT_CTR[b] ?? 0.005;
  const same = own.filter((t) => bucket(t.position) === b);
  if (same.length < SELF_CALIBRATE_MIN) return fallback;
  const impressions = same.reduce((n, t) => n + t.impressions, 0);
  const clicks = same.reduce((n, t) => n + t.clicks, 0);
  return impressions && clicks ? clicks / impressions : fallback;
}

const STOP_WORDS = new Set(
  (
    "a an and are as at be best by can do does for from get how i in is it my near of on or " +
    "the to vs what when where which who why will with without you your"
  ).split(" "),
);

function tokens(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter(Boolean);
}

/** Terms with the same key are one article: same words, ignoring order, stop words and the brand. */
export function groupKey(query: string, brandWords: string[]): string {
  const brand = new Set(brandWords);
  const kept = [...new Set(tokens(query))].filter((t) => !STOP_WORDS.has(t) && !brand.has(t));
  return kept.length ? kept.sort().join(" ") : tokens(query).join(" ");
}

function letterCount(word: string): number {
  return word.replace(/[^\p{L}\p{N}]/gu, "").length;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function nameMatcher(appName: string): (query: string) => boolean {
  const words = appName
    .normalize("NFKC")
    .split(/\s+/)
    .filter((w) => letterCount(w) >= 3);
  if (!words.length) return () => false;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeRegExp).join("|")})`, "iu");
  return (query) => pattern.test(query.normalize("NFKC"));
}

function minImpressions(days: number): number {
  return Math.max(10, Math.round((20 * days) / 90));
}

function isHomeOrUnrelated(page: string, query: string, brandWords: string[]): boolean {
  let path: string;
  try {
    path = new URL(page).pathname;
  } catch {
    path = page;
  }
  if (path === "/" || path === "") return true;
  const wanted = new Set(groupKey(query, brandWords).split(" "));
  return !tokens(decodeURIComponent(path)).some((t) => wanted.has(t));
}

const round = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places;
const percent = (n: number) => `${round(n * 100)}%`;

function why(kind: IdeaKind, t: Term, expected: number): string {
  switch (kind) {
    case "shown-not-chosen":
      return `People see this at position ${round(t.position)} but rarely click (${percent(t.ctr)}; about ${percent(expected)} is usual there). Rewrite the page's title and description.`;
    case "almost-there":
      return `You're around position ${round(t.position)}. A page focused on this, or a better one, could reach the top results.`;
    case "no-page":
      return "No page of yours is about this: only the home page or an unrelated page shows up. Write an article about it.";
    case "rising":
      return t.previousImpressions
        ? `Shown ${String(t.impressions)} times, up from ${String(t.previousImpressions)} in the period before. Write about it while it grows.`
        : `New: shown ${String(t.impressions)} times, and not at all in the period before. Write about it while it's fresh.`;
  }
}

type Candidate = { kind: IdeaKind; term: Term; score: number; why: string };

export function analyse(
  input: AnalysisInput,
  meta: Pick<SearchTermsReport, "generatedAt" | "source" | "property" | "window">,
): SearchTermsReport {
  const notes: string[] = [];
  const brandWords = tokens(input.appName).filter((w) => letterCount(w) >= 3);

  const pagesByQuery = new Map<string, { page: string; impressions: number }[]>();
  for (const r of input.byQueryPage ?? []) {
    const [query, page] = r.keys;
    if (query === undefined || page === undefined) continue;
    const list = pagesByQuery.get(query) ?? [];
    list.push({ page, impressions: r.impressions });
    pagesByQuery.set(query, list);
  }
  const previous = new Map((input.previous ?? []).map((r) => [r.keys[0] ?? "", r.impressions]));

  const all: Term[] = input.byQuery.map((r) => {
    const query = r.keys[0] ?? "";
    const pages = (pagesByQuery.get(query) ?? []).sort((a, b) => b.impressions - a.impressions);
    return {
      query,
      clicks: r.clicks,
      impressions: r.impressions,
      ctr: r.ctr,
      position: r.position ?? 0,
      topPage: pages[0]?.page ?? null,
      pages,
      previousImpressions: input.previous ? (previous.get(query) ?? 0) : null,
    };
  });

  // Brand: Google's own classification when it has rows, otherwise the app's name.
  let brandMethod: SearchTermsReport["brandMethod"];
  let isBranded: (t: Term) => boolean;
  if (input.branded?.length) {
    brandMethod = "google";
    const score = new Map<string, number>();
    for (const r of input.branded) {
      const [query, label] = r.keys;
      if (query === undefined) continue;
      const sign = label === "BRANDED" ? 1 : label === "NON_BRANDED" ? -1 : 0;
      score.set(query, (score.get(query) ?? 0) + sign * r.impressions);
    }
    isBranded = (t) => (score.get(t.query) ?? 0) > 0;
  } else {
    brandMethod = "name-match";
    const matches = nameMatcher(input.appName);
    isBranded = (t) => matches(t.query);
    notes.push(
      "Google doesn't split brand searches for this site yet (it does for sites with enough searches), so searches containing the app's name count as your brand.",
    );
  }
  const branded = all.filter(isBranded);
  const terms = all.filter((t) => !isBranded(t));
  const byClicks = (a: Term, b: Term) => b.clicks - a.clicks || b.impressions - a.impressions;
  terms.sort(byClicks);
  branded.sort(byClicks);

  // Ideas.
  const min = minImpressions(meta.window.days);
  const calibration = terms.filter((t) => t.impressions >= min);
  // No earlier data at all means the site is new: every term would look like it was rising.
  const hadEarlierData = (input.previous?.length ?? 0) > 0;
  const defaults = { used: false };
  const expect = (position: number) => {
    const b = bucket(position);
    if (calibration.filter((t) => bucket(t.position) === b).length < SELF_CALIBRATE_MIN)
      defaults.used = true;
    return expectedCtr(position, calibration);
  };
  const candidates: Candidate[] = [];
  for (const t of terms) {
    if (t.impressions < min) continue;
    const expected = expect(t.position);
    let kind: IdeaKind | null = null;
    let score = 0;
    if (t.position < 5 && t.impressions >= 5 * min && t.ctr < 0.5 * expected) {
      kind = "shown-not-chosen";
      score = t.impressions * (expected - t.ctr);
    } else if (t.position >= 5 && t.position <= 20) {
      kind = "almost-there";
      score = t.impressions * Math.max(0, expect(3) - t.ctr);
    } else if (
      input.byQueryPage &&
      t.topPage &&
      isHomeOrUnrelated(t.topPage, t.query, brandWords)
    ) {
      kind = "no-page";
      score = t.impressions;
    } else if (
      hadEarlierData &&
      t.previousImpressions !== null &&
      t.impressions >= 2 * t.previousImpressions
    ) {
      kind = "rising";
      score = t.impressions - t.previousImpressions;
    }
    if (kind) candidates.push({ kind, term: t, score, why: why(kind, t, expected) });
  }

  const groups = new Map<string, Candidate[]>();
  for (const c of candidates) {
    const id = `${c.kind}|${groupKey(c.term.query, brandWords)}`;
    groups.set(id, [...(groups.get(id) ?? []), c]);
  }
  const ideas: Idea[] = [...groups.values()].map((members) => {
    members.sort((a, b) => b.term.impressions - a.term.impressions);
    const lead = members[0] as Candidate;
    const impressions = members.reduce((n, m) => n + m.term.impressions, 0);
    const weighted = members.reduce((n, m) => n + m.term.position * m.term.impressions, 0);
    return {
      kind: lead.kind,
      lead: lead.term.query,
      terms: members.map((m) => m.term.query),
      clicks: members.reduce((n, m) => n + m.term.clicks, 0),
      impressions,
      position: impressions ? round(weighted / impressions, 2) : lead.term.position,
      page: lead.term.topPage,
      why: lead.why,
      score: round(
        members.reduce((n, m) => n + m.score, 0),
        2,
      ),
    };
  });
  ideas.sort(
    (a, b) => b.score - a.score || IDEA_KINDS.indexOf(a.kind) - IDEA_KINDS.indexOf(b.kind),
  );

  if (!all.length) {
    notes.unshift(
      "No search data yet: Google has no search data for this site yet. It usually takes a few weeks after launch.",
    );
  }
  if (defaults.used && candidates.length) {
    notes.push(
      "Where the site has fewer than 5 terms at a position, the usual click-through rate is a rough default, not your own.",
    );
  }
  notes.push(
    "Google hides rare searches for privacy, so the terms add up to less than the site's total.",
  );

  const sum = (rows: { clicks: number; impressions: number }[]) => ({
    clicks: rows.reduce((n, r) => n + r.clicks, 0),
    impressions: rows.reduce((n, r) => n + r.impressions, 0),
  });

  return {
    ...meta,
    totals: sum(all),
    ai: input.ai ? sum(input.ai) : null,
    brandMethod,
    ideas: ideas.slice(0, MAX_IDEAS),
    terms,
    branded,
    notes,
  };
}
