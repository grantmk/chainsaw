// The search-terms report: written to .chainsaw/search-terms.json for the Assistant's
// Search terms step, and as docs/app/search-terms.md for agents (docs/adr/0036, 0038).
import { z } from "zod";

export const REPORT_JSON = ".chainsaw/search-terms.json";
export const REPORT_MD = "docs/app/search-terms.md";

export const IDEA_KINDS = ["shown-not-chosen", "almost-there", "no-page", "rising"] as const;
export type IdeaKind = (typeof IDEA_KINDS)[number];

export const IDEA_LABELS: Record<IdeaKind, string> = {
  "shown-not-chosen": "Shown, not chosen",
  "almost-there": "Almost there",
  "no-page": "No page of its own",
  rising: "Rising",
};

const termSchema = z.object({
  query: z.string(),
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.number(),
  position: z.number(),
  topPage: z.string().nullable(),
  pages: z.array(z.object({ page: z.string(), impressions: z.number() })),
  previousImpressions: z.number().nullable(),
});
export type Term = z.infer<typeof termSchema>;

const ideaSchema = z.object({
  kind: z.enum(IDEA_KINDS),
  lead: z.string(),
  terms: z.array(z.string()),
  clicks: z.number(),
  impressions: z.number(),
  position: z.number(),
  page: z.string().nullable(),
  why: z.string(),
  score: z.number(),
});
export type Idea = z.infer<typeof ideaSchema>;

export const searchTermsReportSchema = z.object({
  generatedAt: z.string(),
  source: z.enum(["api", "csv"]),
  property: z.string().nullable(),
  window: z.object({ start: z.string(), end: z.string(), days: z.number() }),
  totals: z.object({ clicks: z.number(), impressions: z.number() }),
  ai: z.object({ clicks: z.number(), impressions: z.number() }).nullable(),
  brandMethod: z.enum(["google", "name-match"]),
  ideas: z.array(ideaSchema),
  terms: z.array(termSchema),
  branded: z.array(termSchema),
  notes: z.array(z.string()),
});
export type SearchTermsReport = z.infer<typeof searchTermsReportSchema>;
