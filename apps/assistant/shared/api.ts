// Request/response shapes between the Assistant's server and its UI (one definition for both).
import { z } from "zod";
import { brandSchema, DESTINATIONS, type AppConfig, type Placeholder } from "@chainsaw/config/app";
import type { SearchTermsReport } from "@chainsaw/cli/search-console/report";
import type { PlanEntry } from "@chainsaw/cli/provision";
import {
  PROVIDERS,
  type Provider,
  type ServerCatalog,
  type Zone,
} from "@chainsaw/cli/servers/catalog";

/** The fields the Details step edits (docs/adr/0027). Everything else in the config is untouched. */
export const DETAILS_FIELDS = [
  "name",
  "description",
  "destinations",
  "slug",
  "scheme",
  "bundleId",
  "androidPackage",
  "windowsIdentity",
  "domains",
  "emailFrom",
] as const satisfies readonly (keyof AppConfig)[];
export type DetailsField = (typeof DETAILS_FIELDS)[number];
export type Details = Pick<AppConfig, DetailsField>;

/** Loose shape for saving: the server validates the merged config with the real schema. */
export const detailsUpdateSchema = z.object({
  name: z.string(),
  description: z.string(),
  destinations: z.array(z.enum(DESTINATIONS)),
  slug: z.string(),
  scheme: z.string(),
  bundleId: z.string(),
  androidPackage: z.string(),
  windowsIdentity: z.string(),
  domains: z.object({
    site: z.string(),
    app: z.string(),
    api: z.string(),
    admin: z.string(),
    downloads: z.string(),
    media: z.string(),
    updates: z.string(),
  }),
  emailFrom: z.string(),
});

export interface Issue {
  /** Dotted path into chainsaw.config.ts, e.g. `domains.site`. */
  path: string;
  message: string;
}

export type ConfigResponse =
  | { ok: true; config: AppConfig; placeholders: Placeholder[] }
  | { ok: false; error: string; issues: Issue[] };

export type SaveResponse =
  | { ok: true; config: AppConfig; changed: string[] }
  | { ok: false; error: string; issues: Issue[] };

export type StepId =
  | "details"
  | "github"
  | "idea"
  | "look"
  | "accounts"
  | "keys"
  | "servers"
  | "run"
  | "provision"
  | "ship"
  | "search";

export interface StepStatus {
  id: StepId;
  title: string;
  /** done: its check passed. todo: built, check not passing yet. coming: not built yet. */
  status: "done" | "todo" | "coming";
  /** Why it isn't done yet, in plain English. */
  reasons: string[];
}

export interface Registrar {
  name: string;
  url: string;
  /** The link carries the template owner's affiliate ID. */
  affiliate: boolean;
  note?: string;
}

export interface DomainCheck {
  domain: string;
  status: "available" | "registered" | "unknown";
  detail?: string;
  registrars: Registrar[];
}

export interface Agent {
  id: string;
  name: string;
  command: string;
}

export interface AgentsResponse {
  installed: Agent[];
  /** The remembered choice, or the default (Claude Code when installed). */
  chosen: string | null;
}

export const chooseAgentSchema = z.object({ id: z.string().min(1) });

export interface TerminalSession {
  name: string;
  label: string;
  /** The foreground command (e.g. `bash`, `claude`); used to warn before ending a busy session. */
  command: string;
  busy: boolean;
  /** For joining from your own terminal; null when sessions aren't persistent. */
  attachCommand: string | null;
}

export interface TerminalsResponse {
  /** tmux: sessions survive the browser and the Assistant. plain: they stop with the Assistant. */
  mode: "tmux" | "plain";
  /** The program that keeps sessions alive (or would): tmux, or psmux on Windows. */
  program: "tmux" | "psmux";
  installHint: string | null;
  sessions: TerminalSession[];
}

export const createTerminalSchema = z.object({
  label: z.string().trim().min(1).max(40),
  /** Typed into the new session without pressing Enter. */
  text: z.string().max(4000).optional(),
});
export const typeTextSchema = z.object({ text: z.string().min(1).max(4000) });
export const renameTerminalSchema = z.object({ label: z.string().trim().min(1).max(40) });

/** Messages the browser sends over a terminal WebSocket. */
export const terminalClientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("input"), data: z.string().max(65536) }),
  z.object({
    type: z.literal("resize"),
    cols: z.number().int().min(2).max(1000),
    rows: z.number().int().min(2).max(1000),
  }),
]);
export type TerminalClientMessage = z.infer<typeof terminalClientMessageSchema>;

export interface IdeaResponse {
  prompt: string;
}

/** The GitHub step (docs/adr/0030): this folder's own repository, made with the GitHub CLI. */
export interface GitHubResponse {
  /** missing: `gh` isn't installed. signed-out: `gh auth login` needed. */
  cli: "missing" | "signed-out" | "ready";
  installHint: string;
  login: string | null;
  /** Where a repo can be created: the signed-in account, then its organisations. */
  owners: string[];
  /** `origin`, when it's this app's own GitHub repository. */
  repo: { name: string; url: string } | null;
  /** `origin` still points at the chainsaw template; creating the repo moves it to `upstream`. */
  originIsTemplate: boolean;
  /** `origin` is set but isn't on GitHub. */
  otherOrigin: string | null;
  upstream: string | null;
  /** Commits to push; a folder without any gets the repo now and pushes later. */
  hasCommits: boolean;
  suggestedName: string;
}

const ownerSchema = z
  .string()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, "A GitHub account or organisation name.");
const repoNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9._-]{1,100}$/, "Letters, digits, '.', '-' and '_' only.")
  .refine((name) => name !== "." && name !== "..", "Not a valid repository name.");

export const createRepoSchema = z.object({
  owner: ownerSchema,
  name: repoNameSchema,
  visibility: z.enum(["private", "public"]),
});
export type CreateRepo = z.infer<typeof createRepoSchema>;

export const linkRepoSchema = z.object({
  repo: z
    .string()
    .trim()
    .transform((value) =>
      value
        .replace(/^https:\/\/github\.com\//i, "")
        .replace(/\.git$/, "")
        .replace(/\/$/, ""),
    )
    .pipe(z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/, "owner/name, e.g. acme/notes")),
});

/** The Run step: each part of the app, started and stopped with a button (server/run.ts). */
export type PartState =
  "stopped" | "starting" | "running" | "stopping" | "working" | "done" | "failed";

export interface PartLink {
  label: string;
  url: string;
  /** e.g. how to sign in there. */
  note?: string;
}

export interface PartAction {
  id: string;
  label: string;
  primary?: boolean;
}

export interface PartStatus {
  id: string;
  kind: "service" | "task";
  title: string;
  description: string;
  state: PartState;
  /** What it's doing right now, in words. */
  activity: string | null;
  /** Why the last action failed, in words. */
  error: string | null;
  /** What the last action found (e.g. things still to do), shown with its output. */
  notice: string | null;
  /** Shown while it's running. */
  links: PartLink[];
  /** The buttons available now. */
  actions: PartAction[];
  /** The output of what it ran, newest last. */
  log: string[];
  /** Why it can't run on this computer (e.g. Docker isn't installed), with what to do. */
  unavailable: string | null;
  /** What to do next, in words (e.g. "Plug your phone in with a cable"). */
  hint: string | null;
}

export interface RunResponse {
  parts: PartStatus[];
}

export type RepoActionResponse =
  { ok: true; github: GitHubResponse } | { ok: false; error: string };

// Search terms (docs/adr/0038)
export const SEARCH_PART = "search";
export const SEARCH_DAYS = [28, 90, 180] as const;
export type SearchDays = (typeof SEARCH_DAYS)[number];

export const searchKeySchema = z.object({ contents: z.string().max(20_000) });
export const searchExportSchema = z.object({
  name: z.string().regex(/\.(zip|csv)$/i),
  base64: z.string().max(7_000_000),
});

export interface SearchConsoleProblem {
  code: string;
  message: string;
  link?: string;
  linkLabel?: string;
}

export interface SearchConsoleStatus {
  /** The service account (never the key itself). */
  key: { email: string; projectId: string } | null;
  /** The Search Console property found by the last check. */
  property: string | null;
  /** Search Console's users page for this site's property, to add the service account. */
  usersPage: string;
  problem: SearchConsoleProblem | null;
  report: SearchTermsReport | null;
}

// Accounts and Keys (docs/adr/0039, 0042). Key values go to the server only: nothing here carries one.
export interface AccountRow {
  id: string;
  name: string;
  url: string;
  cost: string;
  lead: string;
  why: string;
  /** The owner ticked "I have this account". */
  have: boolean;
  /** A key for it passed its check. */
  proven: boolean;
}
export interface AccountsStatus {
  accounts: AccountRow[];
}
export const accountHaveSchema = z.object({ have: z.boolean() });

export interface KeyFieldView {
  name: string;
  label: string;
  secret: boolean;
  multiline: boolean;
  file: string | null;
  /** Saved in the app's keys file (the value never leaves the server). */
  stored: boolean;
}
export interface KeyRow {
  id: string;
  service: string;
  link: string;
  howTo: string[];
  copy: { label: string; text: string } | null;
  /** Shown as "or" between keys that stand in for each other. */
  group: string | null;
  fields: KeyFieldView[];
  result: { ok: boolean; detail: string; checkedAt: string } | null;
}
/** This computer's age key, which locks every app's keys file (docs/adr/0042). No secret here. */
export interface LockStatus {
  /** The key's public half, or null before this computer has one. */
  recipient: string | null;
  /** The owner said the recovery key is saved somewhere safe. Keys can be saved only after. */
  recoveryConfirmed: boolean;
  /** Where the key is kept on this computer. */
  storedIn: "keychain" | "file" | "memory";
}
/** The central key store (docs/adr/0043): where it is and what needs the owner. */
export interface KeyStoreStatus {
  /** The folder holding every app's keys file. */
  dir: string;
  /** It's somewhere other than this computer's own ~/.chainsaw/keys (a synced folder). */
  synced: boolean;
  /** A sync service's conflicted copies of this app's file, beside it. */
  conflicts: string[];
  /** Synced folders found on this computer. */
  syncFolders: { name: string; path: string }[];
}
export interface KeysStatus {
  lock: LockStatus;
  store: KeyStoreStatus;
  keys: KeyRow[];
  /** Needed keys (or groups) that haven't passed yet. */
  missing: string[];
  /** Why the keys file couldn't be opened just now, in plain words. */
  problem: string | null;
}
export const moveStoreSchema = z.object({ target: z.string().trim().min(1).max(1000).nullable() });
export const resolveConflictSchema = z.object({
  name: z.string().min(1).max(300),
  keep: z.enum(["this", "other"]),
});
export type MoveStoreResponse =
  { ok: true; setAside: string[]; keys: KeysStatus } | { ok: false; error: string };
export const restoreLockSchema = z.object({ recoveryKey: z.string().trim().min(1).max(200) });
/** The new key, shown once as the recovery key for the owner to keep. */
export type CreateLockResponse =
  { ok: true; recoveryKey: string; keys: KeysStatus } | { ok: false; error: string };
export const saveKeySchema = z.object({
  values: z.record(z.string().max(100), z.string().max(20_000)),
});
export type KeyActionResponse =
  | { ok: true; result: { ok: boolean; detail: string } | null; keys: KeysStatus }
  | { ok: false; error: string };

// Servers (docs/adr/0040). The catalogue is read with the saved provider key on the server; the
// page sees only what's for sale.
export interface HostLink {
  provider: Provider;
  name: string;
  /** The provider's price list. */
  url: string;
  /** The link carries the template owner's affiliate ID. */
  affiliate: boolean;
}
export interface ServerPick {
  location: string;
  offer: string;
}
export interface ServersStatus {
  providers: (HostLink & {
    /** Its key is saved and passed its check on the Keys step. */
    ready: boolean;
  })[];
  /** Whose catalogue is shown. */
  provider: Provider | null;
  catalog: ServerCatalog | null;
  /** Why the catalogue couldn't be read, in plain words. */
  problem: string | null;
  /** What we'd pick: near the app's users, the same architecture as this computer. */
  suggested: {
    zone: Zone;
    architecture: "x86" | "arm";
    shared: ServerPick | null;
    staging: ServerPick | null;
  } | null;
  floors: Record<"shared" | "staging", { vcpus: number; memoryGb: number }>;
  saved: NonNullable<AppConfig["hosting"]> | null;
  /** The saved choice's server names still match the domain (else it needs saving again). */
  current: boolean;
  hostnames: { production: string; staging: string };
  /** The Details step still has the template's example.com. */
  needsDomain: boolean;
}
export const saveServersSchema = z.object({
  provider: z.enum(PROVIDERS),
  location: z.string().min(1).max(63),
  production: z.string().min(1).max(63),
  /** A separate staging server's size, or null to share production's. */
  staging: z.string().min(1).max(63).nullable(),
});
export type SaveServers = z.infer<typeof saveServersSchema>;
export type ServersActionResponse =
  { ok: true; servers: ServersStatus } | { ok: false; error: string };

// The Look step (docs/adr/0045): brand colours and the one picture every icon is made from.
export const saveColoursSchema = brandSchema;
export type SaveColours = z.infer<typeof saveColoursSchema>;
export const saveIconSchema = z.object({ base64: z.string().max(7_000_000) });

/** The icons the Assistant shows as previews, by name. */
export const LOOK_PREVIEWS = [
  "icon.png",
  "android-icon-foreground.png",
  "android-icon-background.png",
  "splash-icon.png",
  "favicon.png",
] as const;
export type LookPreview = (typeof LOOK_PREVIEWS)[number];

export interface LookStatus {
  brand: SaveColours;
  /** Changes whenever the icons are made again, so previews reload. Null until there's a picture. */
  iconVersion: string | null;
}
export type LookActionResponse = { ok: true; look: LookStatus } | { ok: false; error: string };

// The Provision step (docs/adr/0047): the plan in words, progress while it runs, and each gate's
// question for the owner to approve. No key or secret value ever reaches the page.
export type { PlanEntry, PlanState } from "@chainsaw/cli/provision";
export interface ProvisionStatus {
  running: boolean;
  /** The last few things done or being done, newest last. */
  progress: string[];
  /** What the last run changed. */
  changed: string[];
  /** Why the last run couldn't go on at all, in plain words. */
  problem: string | null;
  checkedAt: string | null;
  plan: PlanEntry[];
}
export const startProvisionSchema = z.object({
  /** Gate ids the owner approved on the page, exact terms included. */
  approved: z.array(z.string().max(500)).max(20).default([]),
});
