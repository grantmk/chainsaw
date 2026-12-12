import { describe, expect, it } from "vitest";
import { analyse, expectedCtr, groupKey, type AnalysisInput } from "./analyse.ts";
import type { Row } from "./client.ts";
import { searchTermsReportSchema, type Term } from "./report.ts";

const meta = {
  generatedAt: "2026-12-12T10:00:00.000Z",
  source: "api" as const,
  property: "sc-domain:example.com",
  window: { start: "2026-09-01", end: "2026-11-29", days: 90 },
};

const row = (keys: string[], impressions: number, clicks: number, position: number): Row => ({
  keys,
  impressions,
  clicks,
  ctr: impressions ? clicks / impressions : 0,
  position,
});

const input = (over: Partial<AnalysisInput>): AnalysisInput => ({
  byQuery: [],
  byQueryPage: null,
  previous: null,
  branded: null,
  ai: null,
  appName: "Budgetly",
  ...over,
});

describe("analyse", () => {
  it("says when there's no data yet (empty input)", () => {
    const report = analyse(input({}), meta);
    expect(report.ideas).toEqual([]);
    expect(report.terms).toEqual([]);
    expect(report.notes.join(" ")).toContain("No search data yet");
  });

  it("finds almost-there terms", () => {
    const report = analyse(
      input({ byQuery: [row(["budget planner for students"], 400, 2, 8)] }),
      meta,
    );
    expect(report.ideas).toHaveLength(1);
    expect(report.ideas[0]).toMatchObject({
      kind: "almost-there",
      lead: "budget planner for students",
      impressions: 400,
      clicks: 2,
    });
  });

  it("finds shown-not-chosen terms and names the page", () => {
    const report = analyse(
      input({
        byQuery: [row(["envelope budgeting"], 1000, 20, 2.1)],
        byQueryPage: [row(["envelope budgeting", "https://example.com/envelopes/"], 1000, 20, 2.1)],
      }),
      meta,
    );
    expect(report.ideas[0]).toMatchObject({
      kind: "shown-not-chosen",
      page: "https://example.com/envelopes/",
    });
  });

  it("finds no-page terms when only the home page ranks", () => {
    const report = analyse(
      input({
        byQuery: [row(["zero based budget"], 50, 0, 25)],
        byQueryPage: [row(["zero based budget", "https://example.com/"], 50, 0, 25)],
      }),
      meta,
    );
    expect(report.ideas[0]).toMatchObject({ kind: "no-page", page: "https://example.com/" });
  });

  it("finds no-page terms when the page is about something else", () => {
    const report = analyse(
      input({
        byQuery: [row(["zero based budget"], 50, 0, 25)],
        byQueryPage: [row(["zero based budget", "https://example.com/pricing/"], 50, 0, 25)],
      }),
      meta,
    );
    expect(report.ideas[0]?.kind).toBe("no-page");
  });

  it("finds rising terms", () => {
    const report = analyse(
      input({
        byQuery: [row(["budget app for couples"], 100, 0, 30)],
        previous: [row(["budget app for couples"], 20, 0, 40)],
      }),
      meta,
    );
    expect(report.ideas[0]).toMatchObject({ kind: "rising", score: 80 });
    expect(report.terms[0]?.previousImpressions).toBe(20);
  });

  it("puts a query in one idea, in kind order", () => {
    const report = analyse(
      input({
        byQuery: [row(["envelope budgeting"], 1000, 20, 3)],
        byQueryPage: [row(["envelope budgeting", "https://example.com/"], 1000, 20, 3)],
        previous: [],
      }),
      meta,
    );
    expect(report.ideas.map((i) => i.kind)).toEqual(["shown-not-chosen"]);
  });

  it("leaves out terms with too few impressions, but keeps them in the table", () => {
    const report = analyse(input({ byQuery: [row(["rare thing"], 5, 0, 8)] }), meta);
    expect(report.ideas).toEqual([]);
    expect(report.terms).toHaveLength(1);
  });

  it("merges terms that differ only in word order and stop words", () => {
    expect(groupKey("best budget app for students", [])).toBe(
      groupKey("budget app students best", []),
    );
    const report = analyse(
      input({
        byQuery: [
          row(["best budget app for students"], 300, 1, 9),
          row(["budget app students best"], 100, 1, 12),
        ],
      }),
      meta,
    );
    expect(report.ideas).toHaveLength(1);
    expect(report.ideas[0]).toMatchObject({
      lead: "best budget app for students",
      terms: ["best budget app for students", "budget app students best"],
      impressions: 400,
      position: 9.75,
    });
  });

  it("uses Google's brand split when it has rows", () => {
    const report = analyse(
      input({
        appName: "Something Else",
        byQuery: [row(["budgetly login"], 500, 100, 1), row(["budget planner"], 400, 2, 8)],
        branded: [
          { ...row(["budgetly login", "BRANDED"], 500, 100, 1) },
          { ...row(["budget planner", "NON_BRANDED"], 400, 2, 8) },
        ],
      }),
      meta,
    );
    expect(report.brandMethod).toBe("google");
    expect(report.branded.map((t) => t.query)).toEqual(["budgetly login"]);
    expect(report.ideas.map((i) => i.lead)).toEqual(["budget planner"]);
  });

  it("falls back to the app's name, escaping it (brand fallback escapes)", () => {
    const plus = analyse(
      input({ appName: "C++ Notes", byQuery: [row(["c++ notes login"], 500, 5, 8)], branded: [] }),
      meta,
    );
    expect(plus.brandMethod).toBe("name-match");
    expect(plus.branded.map((t) => t.query)).toEqual(["c++ notes login"]);
    expect(() =>
      analyse(input({ appName: "🍕 app", byQuery: [row(["pizza"], 50, 0, 8)] }), meta),
    ).not.toThrow();
    const cafe = analyse(
      input({ appName: "Café", byQuery: [row(["café hours"], 50, 0, 8)] }),
      meta,
    );
    expect(cafe.branded).toHaveLength(1);
  });

  it("sums AI-feature figures", () => {
    const report = analyse(
      input({
        ai: [{ keys: [], clicks: 3, impressions: 90, ctr: 0.03, position: null }],
      }),
      meta,
    );
    expect(report.ai).toEqual({ clicks: 3, impressions: 90 });
  });

  it("produces a report the schema accepts", () => {
    const report = analyse(
      input({
        byQuery: [row(["budget planner"], 400, 2, 8)],
        byQueryPage: [row(["budget planner", "https://example.com/"], 400, 2, 8)],
        previous: [],
        branded: [],
      }),
      meta,
    );
    expect(searchTermsReportSchema.parse(report)).toEqual(report);
  });
});

describe("review fixes", () => {
  it("isn't dragged to zero by searches seen once and never clicked (review: calibration)", () => {
    const report = analyse(
      input({
        byQuery: [
          ...Array.from({ length: 8 }, (_, i) => row([`rare ${String(i)}`], 1, 0, 2)),
          row(["envelope budgeting"], 1000, 20, 2.1),
        ],
      }),
      meta,
    );
    expect(report.ideas[0]).toMatchObject({ kind: "shown-not-chosen", lead: "envelope budgeting" });
  });

  it("calls a term new, not rising, when it wasn't there before", () => {
    const report = analyse(
      input({
        byQuery: [row(["budget app for couples"], 100, 0, 30), row(["old term"], 5, 0, 30)],
        previous: [row(["old term"], 5, 0, 30)],
      }),
      meta,
    );
    expect(report.ideas[0]?.why).toMatch(/^New:/);
  });

  it("doesn't call everything rising on a site with no earlier data", () => {
    const report = analyse(
      input({ byQuery: [row(["budget app for couples"], 100, 0, 30)], previous: [] }),
      meta,
    );
    expect(report.ideas).toEqual([]);
  });
});

describe("expectedCtr", () => {
  const term = (position: number, ctr: number): Term => ({
    query: `q${Math.random()}`,
    clicks: Math.round(ctr * 100),
    impressions: 100,
    ctr,
    position,
    topPage: null,
    pages: [],
    previousImpressions: null,
  });

  it("uses rough defaults with fewer than five terms at a position", () => {
    expect(expectedCtr(1, [])).toBe(0.25);
    expect(expectedCtr(2.4, [])).toBe(0.15);
    expect(expectedCtr(7, [])).toBe(0.03);
  });

  it("learns from the site's own terms (self-calibrated CTR)", () => {
    const own = Array.from({ length: 6 }, () => term(1, 0.5));
    expect(expectedCtr(1, own)).toBe(0.5);
  });
});
