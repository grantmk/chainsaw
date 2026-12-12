// A thin Search Console client (docs/adr/0038): REST with our own Zod schemas, because the
// generated @googleapis/searchconsole lags Google's newest request fields (e.g. `scope`).
// google-auth-library only signs the service account's token.
import { JWT } from "google-auth-library";
import { z } from "zod";
import type { ServiceAccountKey } from "./key.ts";

export const READONLY_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const API_BASE = "https://www.googleapis.com/webmasters/v3";
const PAGE = 25_000; // Google's largest rowLimit
const MAX_ROWS = 50_000; // Google keeps at most this many rows a day per search type

const permissionLevels = [
  "siteOwner",
  "siteFullUser",
  "siteRestrictedUser",
  "siteUnverifiedUser",
] as const;
const siteSchema = z.object({
  siteUrl: z.string(),
  permissionLevel: z.enum(permissionLevels),
});
export type Site = z.infer<typeof siteSchema>;

export type Dimension = "query" | "page" | "country" | "device" | "date" | "brandedClassification";
export type QueryRequest = {
  startDate: string;
  endDate: string;
  dimensions: Dimension[];
  type?: "web";
  scope?: "overall" | "generativeAi";
  dataState?: "final";
};

const rowSchema = z.object({
  keys: z.array(z.string()).default([]),
  clicks: z.number(),
  impressions: z.number(),
  ctr: z.number(),
  position: z.number().optional(),
});
export type Row = {
  keys: string[];
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export interface SearchConsole {
  listSites(): Promise<Site[]>;
  /** Pages through Google's rows, 25,000 at a time, up to the 50,000 Google keeps. */
  query(siteUrl: string, request: QueryRequest): Promise<Row[]>;
}

export type ClientOptions = {
  fetch?: typeof fetch;
  token?: () => Promise<string>;
  apiBase?: string;
};

export type SearchConsoleErrorCode =
  "api-disabled" | "no-access" | "key-revoked" | "busy" | "other";

export class SearchConsoleError extends Error {
  readonly code: SearchConsoleErrorCode;
  readonly link: string | undefined;
  constructor(code: SearchConsoleErrorCode, message: string, link?: string) {
    super(message);
    this.name = "SearchConsoleError";
    this.code = code;
    this.link = link;
  }
}

const googleErrorSchema = z.object({
  error: z.object({
    code: z.number().optional(),
    status: z.string().optional(),
    message: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
    details: z.array(z.object({ reason: z.string().optional() }).loose()).optional(),
  }),
});

export function enableApiLink(projectId: string): string {
  return `https://console.cloud.google.com/apis/library/searchconsole.googleapis.com?project=${encodeURIComponent(projectId)}`;
}

function toError(status: number, body: unknown, key: ServiceAccountKey): SearchConsoleError {
  const parsed = googleErrorSchema.safeParse(body);
  const error = parsed.success ? parsed.data.error : undefined;
  const reasons = [
    ...(error?.details ?? []).map((d) => d.reason),
    ...(error?.errors ?? []).map((e) => e.reason),
  ];
  if (reasons.includes("SERVICE_DISABLED") || reasons.includes("accessNotConfigured")) {
    return new SearchConsoleError(
      "api-disabled",
      "The Search Console API is turned off in your Google Cloud project. Turn it on, wait a minute, then check again.",
      enableApiLink(key.project_id),
    );
  }
  if (status === 429 || error?.status === "RESOURCE_EXHAUSTED") {
    return new SearchConsoleError("busy", "Google asked us to slow down. Try again in 15 minutes.");
  }
  if (status === 403) {
    return new SearchConsoleError(
      "no-access",
      `Google says ${key.client_email} can't read this site yet. Add it as a user in Search Console (Restricted is enough).`,
    );
  }
  if (status === 401) return revoked();
  return new SearchConsoleError(
    "other",
    `Google answered with an error (${status}${error?.message ? `: ${error.message}` : ""}).`,
  );
}

function revoked(): SearchConsoleError {
  return new SearchConsoleError(
    "key-revoked",
    "Google doesn't accept this key: it may have been deleted or disabled. Make a new key and choose it again.",
  );
}

function defaultToken(key: ServiceAccountKey): () => Promise<string> {
  const jwt = new JWT({ email: key.client_email, key: key.private_key, scopes: [READONLY_SCOPE] });
  return async () => {
    const { token } = await jwt.getAccessToken();
    if (!token) throw new Error("invalid_grant: no token");
    return token;
  };
}

export function createSearchConsole(
  key: ServiceAccountKey,
  options: ClientOptions = {},
): SearchConsole {
  const doFetch = options.fetch ?? fetch;
  const token = options.token ?? defaultToken(key);
  const base = options.apiBase ?? API_BASE;

  async function call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    let bearer: string;
    try {
      bearer = await token();
    } catch (error) {
      if (/invalid_grant|invalid_client|account not found/i.test(String(error))) throw revoked();
      throw new SearchConsoleError(
        "other",
        "Couldn't reach Google to sign in. Check this computer is online, then try again.",
      );
    }
    let response: Response;
    try {
      response = await doFetch(`${base}${path}`, {
        method,
        headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new SearchConsoleError(
        "other",
        "Couldn't reach Google. Check this computer is online, then try again.",
      );
    }
    const json: unknown = await response.json().catch(() => ({}));
    if (!response.ok) throw toError(response.status, json, key);
    return json;
  }

  return {
    async listSites() {
      const json = await call("GET", "/sites");
      return z.object({ siteEntry: z.array(siteSchema).default([]) }).parse(json).siteEntry;
    },
    async query(siteUrl, request) {
      const path = `/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
      const all: Row[] = [];
      for (let startRow = 0; startRow < MAX_ROWS; startRow += PAGE) {
        const json = await call("POST", path, {
          type: "web",
          dataState: "final",
          ...request,
          rowLimit: PAGE,
          startRow,
        });
        const page = z.object({ rows: z.array(rowSchema).default([]) }).parse(json).rows;
        for (const row of page) all.push({ ...row, position: row.position ?? null });
        if (page.length < PAGE) break;
      }
      return all;
    },
  };
}
