import { IDEA_KINDS, type IdeaKind, type SearchTermsReport, type Term } from "./report.ts";

export const IDEA_LABELS: Record<IdeaKind, string> = {
  "shown-not-chosen": "Shown, not chosen",
  "almost-there": "Almost there",
  "no-page": "No page of its own",
  rising: "Rising",
};

const n = (value: number) => Math.round(value).toLocaleString("en-GB");
const cell = (text: string) => text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const pct = (ctr: number) => `${(ctr * 100).toFixed(1)}%`;

function table(terms: Term[]): string[] {
  return [
    "| Term | Clicks | Impressions | CTR | Position |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...terms.map(
      (t) =>
        `| ${cell(t.query)} | ${n(t.clicks)} | ${n(t.impressions)} | ${pct(t.ctr)} | ${t.position.toFixed(1)} |`,
    ),
  ];
}

/** docs/app/search-terms.md: the report for agents writing articles. */
export function toMarkdown(report: SearchTermsReport): string {
  const out: string[] = [
    "# Search terms",
    "",
    "<!-- Made by the Assistant's Search terms step (chainsaw search-terms). Don't edit it: the next run replaces it. -->",
    "",
  ];
  const from =
    report.source === "api" ? `Google's API, ${report.property ?? ""}` : "a Search Console export";
  const dates = report.window.start
    ? `${report.window.start} to ${report.window.end} (${String(report.window.days)} days)`
    : "the dates chosen in the export";
  out.push(`From ${from}, ${dates}. Made ${report.generatedAt.slice(0, 10)}.`, "");
  out.push(`Clicks: ${n(report.totals.clicks)}. Impressions: ${n(report.totals.impressions)}.`);
  if (report.ai) {
    out.push(
      `In Google's AI features: ${n(report.ai.clicks)} clicks from ${n(report.ai.impressions)} impressions.`,
    );
  }
  out.push("", "## Write about these", "");
  if (!report.ideas.length) out.push("Nothing yet.", "");
  for (const kind of IDEA_KINDS) {
    const ideas = report.ideas.filter((i) => i.kind === kind);
    if (!ideas.length) continue;
    out.push(`### ${IDEA_LABELS[kind]}`, "");
    for (const idea of ideas) {
      const also = idea.terms.length > 1 ? ` Also: ${idea.terms.slice(1).join("; ")}.` : "";
      const page = idea.page ? ` Page: ${idea.page}.` : "";
      out.push(
        `- **${idea.lead}**: ${n(idea.impressions)} impressions, ${n(idea.clicks)} clicks, position ${idea.position.toFixed(1)}. ${idea.why}${page}${also}`,
      );
    }
    out.push("");
  }

  out.push("## Every term, by page", "");
  const byPage = new Map<string, Term[]>();
  for (const t of report.terms) {
    const key = t.topPage ?? "";
    byPage.set(key, [...(byPage.get(key) ?? []), t]);
  }
  if (!report.terms.length) out.push("No terms yet.", "");
  for (const [page, terms] of byPage) {
    out.push(`### ${page || "Page not known (from an export)"}`, "", ...table(terms), "");
  }
  if (report.branded.length) {
    out.push(
      "## Your brand's searches",
      "",
      report.brandMethod === "google"
        ? "Google marked these as searches for your brand."
        : "These contain the app's name.",
      "",
      ...table(report.branded),
      "",
    );
  }
  out.push("## Notes", "", ...report.notes.map((note) => `- ${note}`), "");
  return out.join("\n");
}
