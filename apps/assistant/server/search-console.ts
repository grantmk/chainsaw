// The Search terms step's server side (docs/adr/0038): the key, the connection check, the
// saved report and the export upload. The key file never leaves this computer or reaches the page.
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  chooseProperty,
  createSearchConsole,
  ExportFileError,
  forgetKey,
  KEY_FILE,
  KeyFileError,
  readExport,
  readKey,
  REPORT_JSON,
  saveKey,
  SearchConsoleError,
  searchTermsReportSchema,
  usersPageUrl,
  type ClientOptions,
  type SearchTermsReport,
} from "@chainsaw/cli/search-console";
import type { SearchConsoleProblem, SearchConsoleStatus } from "../shared/api.ts";
import { readConfig } from "./config-file.ts";

export const EXPORT_BASE = ".chainsaw/search-console-export";

export const hasKey = (root: string) => existsSync(join(root, KEY_FILE));

/** The export saved by the last upload, if any (.zip or .csv). */
export function savedExport(root: string): string | null {
  const dir = join(root, ".chainsaw");
  if (!existsSync(dir)) return null;
  const name = readdirSync(dir).find((n) => /^search-console-export\.(zip|csv)$/.test(n));
  return name ? join(dir, name) : null;
}

const SERVICE_ACCOUNTS = "https://console.cloud.google.com/iam-admin/serviceaccounts";

export class SearchConsoleStep {
  private readonly root: string;
  private readonly client: ClientOptions;
  private property: string | null = null;
  private problem: SearchConsoleProblem | null = null;

  constructor(root: string, client: ClientOptions = {}) {
    this.root = root;
    this.client = client;
  }

  private async domain(): Promise<string> {
    const config = await readConfig(this.root);
    return config.ok ? config.config.domains.site : "example.com";
  }

  private async report(): Promise<SearchTermsReport | null> {
    try {
      const raw: unknown = JSON.parse(await readFile(join(this.root, REPORT_JSON), "utf8"));
      return searchTermsReportSchema.parse(raw);
    } catch {
      return null;
    }
  }

  async status(check = false): Promise<SearchConsoleStatus> {
    const domain = await this.domain();
    // Which property the site uses isn't known until the key can see it: then link straight to it.
    const anyUsersPage = usersPageUrl();
    let key;
    try {
      key = await readKey(this.root);
    } catch (error) {
      if (!(error instanceof KeyFileError)) throw error;
      key = null;
      this.problem = { code: "bad-key", message: error.message };
    }
    if (!key) this.property = null;
    if (key && check) {
      this.problem = null;
      try {
        const sites = await createSearchConsole(key, this.client).listSites();
        this.property = chooseProperty(sites, domain)?.siteUrl ?? null;
        if (!this.property) {
          this.problem = {
            code: "no-access",
            message: `${key.client_email} can't see ${domain} in Search Console yet. Add it as a user of the site (Restricted is enough). If the site isn't in Search Console at all, add it there first.`,
            link: anyUsersPage,
            linkLabel: "Open Search Console's users page",
          };
        }
      } catch (error) {
        if (!(error instanceof SearchConsoleError)) throw error;
        this.property = null;
        this.problem = {
          code: error.code,
          message: error.message,
          ...(error.code === "api-disabled" && error.link
            ? { link: error.link, linkLabel: "Turn on the Search Console API" }
            : {}),
          ...(error.code === "no-access"
            ? { link: anyUsersPage, linkLabel: "Open Search Console's users page" }
            : {}),
          ...(error.code === "key-revoked"
            ? {
                link: `${SERVICE_ACCOUNTS}?project=${encodeURIComponent(key.project_id)}`,
                linkLabel: "Open your service accounts",
              }
            : {}),
        };
      }
    }
    return {
      key: key ? { email: key.client_email, projectId: key.project_id } : null,
      property: this.property,
      usersPage: this.property ? usersPageUrl(this.property) : anyUsersPage,
      problem: this.problem,
      report: await this.report(),
    };
  }

  /** Throws KeyFileError (a plain message, never the file) for anything but a service-account key. */
  async saveKey(contents: string): Promise<{ email: string; projectId: string }> {
    const key = await saveKey(this.root, contents);
    this.property = null;
    this.problem = null;
    return { email: key.client_email, projectId: key.project_id };
  }

  async forgetKey(): Promise<void> {
    await forgetKey(this.root);
    this.property = null;
    this.problem = null;
  }

  /** Checks the file is an export, then keeps it for the runner's fromCsv action. */
  async saveExport(name: string, bytes: Uint8Array): Promise<void> {
    readExport(bytes, name); // throws ExportFileError with a plain message
    const old = savedExport(this.root);
    if (old) await rm(old, { force: true });
    const ext = name.toLowerCase().endsWith(".zip") ? "zip" : "csv";
    await mkdir(join(this.root, ".chainsaw"), { recursive: true });
    await writeFile(join(this.root, `${EXPORT_BASE}.${ext}`), bytes);
  }
}

export { ExportFileError, KeyFileError };
