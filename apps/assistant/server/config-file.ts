// Reads and writes chainsaw.config.ts in place. magicast edits the file's syntax tree, so comments
// and formatting outside the changed values survive (docs/adr/0027 "Saving").
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { generateCode, parseModule } from "magicast";
import { getDefaultExportOptions } from "magicast/helpers";
import * as prettier from "prettier";
import { appConfigSchema, placeholders, type AppConfig } from "@chainsaw/config/app";
import type { ConfigResponse, Details, Issue, SaveResponse } from "../shared/api.ts";
import { DETAILS_FIELDS } from "../shared/api.ts";

export const CONFIG_FILE = "chainsaw.config.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issuesOf(error: { issues: { path: PropertyKey[]; message: string }[] }): Issue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    message: issue.message,
  }));
}

interface Loaded {
  mod: ReturnType<typeof parseModule>;
  options: Record<string, unknown>;
  /** The plain values, for validation (magicast's options are live proxies). */
  values: unknown;
}

async function load(root: string): Promise<Loaded> {
  const source = await readFile(join(root, CONFIG_FILE), "utf8");
  const mod = parseModule(source);
  let options: unknown;
  try {
    options = getDefaultExportOptions(mod);
  } catch {
    throw new Error(`${CONFIG_FILE} must export defineConfig({ ... }) as its default export.`);
  }
  if (!isRecord(options)) throw new Error(`${CONFIG_FILE}: defineConfig needs an object.`);
  const values: unknown = JSON.parse(JSON.stringify(options));
  return { mod, options, values };
}

export async function readConfig(root: string): Promise<ConfigResponse> {
  let loaded: Loaded;
  try {
    loaded = await load(root);
  } catch (error) {
    return { ok: false, error: (error as Error).message, issues: [] };
  }
  const result = appConfigSchema.safeParse(loaded.values);
  if (!result.success) {
    return { ok: false, error: `${CONFIG_FILE} has problems.`, issues: issuesOf(result.error) };
  }
  return { ok: true, config: result.data, placeholders: placeholders(result.data) };
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Validates the whole config with the Details changes applied, then writes only what changed. */
export function saveDetails(root: string, details: Details): Promise<SaveResponse> {
  return saveFields(root, details, DETAILS_FIELDS);
}

/** The Servers step's choice (docs/adr/0040): the hosting block and the hostnames that follow. */
export function saveHosting(
  root: string,
  choice: Pick<AppConfig, "hosting" | "servers">,
): Promise<SaveResponse> {
  return saveFields(root, choice, ["hosting", "servers"]);
}

/** The Look step's colours (docs/adr/0045). */
export function saveBrand(root: string, brand: AppConfig["brand"]): Promise<SaveResponse> {
  return saveFields(root, { brand }, ["brand"]);
}

async function saveFields(
  root: string,
  patch: Partial<AppConfig>,
  fields: readonly (keyof AppConfig)[],
): Promise<SaveResponse> {
  const loaded = await load(root);
  const before = loaded.values;
  if (!isRecord(before)) throw new Error(`${CONFIG_FILE}: defineConfig needs an object.`);
  const merged: Record<string, unknown> = { ...before, ...patch };
  const result = appConfigSchema.safeParse(merged);
  if (!result.success) {
    return { ok: false, error: "Fix the highlighted fields.", issues: issuesOf(result.error) };
  }
  const changed = fields.filter((key) => !same(before[key], patch[key]));
  if (changed.length > 0) {
    for (const key of changed) loaded.options[key] = patch[key];
    const file = join(root, CONFIG_FILE);
    const prettierConfig = await prettier.resolveConfig(file);
    const code = await prettier.format(generateCode(loaded.mod).code, {
      ...prettierConfig,
      filepath: file,
    });
    await writeFile(file, code);
  }
  return { ok: true, config: result.data, changed };
}
