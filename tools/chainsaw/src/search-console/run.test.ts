import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SearchConsoleError, type QueryRequest, type Row, type SearchConsole } from "./client.ts";
import { REPORT_JSON, REPORT_MD, searchTermsReportSchema } from "./report.ts";
import { searchTerms, windowFor } from "./run.ts";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "search-terms-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const config = { name: "Budgetly", domain: "example.com" };
const today = new Date("2026-12-12T07:00:00Z"); // still 11 December in Los Angeles

function fakeClient(answer: (r: QueryRequest) => Row[] | Error): {
  client: SearchConsole;
  requests: QueryRequest[];
} {
  const requests: QueryRequest[] = [];
  return {
    requests,
    client: {
      listSites: () =>
        Promise.resolve([{ siteUrl: "sc-domain:example.com", permissionLevel: "siteFullUser" }]),
      query: (_site, r) => {
        requests.push(r);
        const got = answer(r);
        return got instanceof Error ? Promise.reject(got) : Promise.resolve(got);
      },
    },
  };
}

const row = (keys: string[], impressions: number, position: number): Row => ({
  keys,
  impressions,
  clicks: 1,
  ctr: 1 / impressions,
  position,
});

describe("windowFor", () => {
  it("uses dates in Pacific time, three days back", () => {
    expect(windowFor(90, today)).toEqual({
      start: "2026-09-10",
      end: "2026-12-08",
      days: 90,
      previous: { start: "2026-06-12", end: "2026-09-09" },
    });
  });
});

describe("searchTerms", () => {
  it("writes json and markdown", async () => {
    const { client, requests } = fakeClient((r) =>
      r.dimensions.includes("page")
        ? [row(["budget planner", "https://example.com/"], 400, 8)]
        : r.scope === "generativeAi"
          ? [row([], 50, 0)]
          : [row(["budget planner"], 400, 8)],
    );
    const lines: string[] = [];
    const report = await searchTerms({
      root,
      days: 90,
      client,
      config,
      today,
      log: (l) => lines.push(l),
    });
    expect(requests).toHaveLength(5);
    expect(requests[0]).toMatchObject({ startDate: "2026-09-10", endDate: "2026-12-08" });
    expect(report.property).toBe("sc-domain:example.com");
    const json: unknown = JSON.parse(await readFile(join(root, REPORT_JSON), "utf8"));
    expect(searchTermsReportSchema.parse(json).ideas[0]?.lead).toBe("budget planner");
    const md = await readFile(join(root, REPORT_MD), "utf8");
    expect(md).toContain("## Write about these");
    expect(md).toContain("budget planner");
    expect(lines.at(-1)).toMatch(/^Found 1 idea from 1 search term/);
  });

  it("turns failing optional queries into notes", async () => {
    const { client } = fakeClient((r) =>
      r.scope === "generativeAi" || r.dimensions.includes("brandedClassification")
        ? new SearchConsoleError("other", "Google answered with an error (400).")
        : [],
    );
    const report = await searchTerms({ root, days: 28, client, config, today, log: () => {} });
    expect(report.ai).toBeNull();
    expect(report.notes.join(" ")).toContain("AI features");
  });

  it("stops on errors that need the owner", async () => {
    const { client } = fakeClient(() => new SearchConsoleError("busy", "slow down"));
    await expect(
      searchTerms({ root, days: 28, client, config, today, log: () => {} }),
    ).rejects.toMatchObject({ code: "busy" });
  });

  it("reads a CSV export without a key (csv mode needs no key)", async () => {
    const report = await searchTerms({
      root,
      days: 90,
      csv: join(import.meta.dirname, "fixtures", "export.zip"),
      config,
      today,
      log: () => {},
    });
    expect(report.source).toBe("csv");
    expect(report.property).toBeNull();
    expect(report.branded.map((t) => t.query)).toEqual(["budgetly login"]);
    expect(report.ideas.length).toBeGreaterThan(0);
  });

  it("names the email and the users link when no property matches", async () => {
    const client: SearchConsole = {
      listSites: () => Promise.resolve([]),
      query: () => Promise.resolve([]),
    };
    await expect(
      searchTerms({
        root,
        days: 28,
        client,
        clientEmail: "reader@p.iam.gserviceaccount.com",
        config,
        today,
        log: () => {},
      }),
    ).rejects.toMatchObject({
      code: "no-access",
      message: expect.stringContaining("reader@p.iam.gserviceaccount.com") as unknown,
    });
  });

  it("asks for a key when there's none", async () => {
    await expect(searchTerms({ root, days: 28, config, today, log: () => {} })).rejects.toThrow(
      /Search terms step/,
    );
  });
});
