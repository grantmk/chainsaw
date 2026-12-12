// The Keys step's logic, shared by the Assistant and `chainsaw keys` (docs/adr/0042): this
// computer's age key, saving a key into the app's encrypted keys file, and checking keys.
// No key value is returned to a caller outside this process, logged, or written unencrypted.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execa } from "execa";
import { z } from "zod";
import { gitHubRepoOf, TEMPLATE_REPO, type AppConfig } from "@chainsaw/config/app";
import { createAgeKey, KeysError, readKeysFile, writeKeysFile, type AgeKey } from "./age-key.ts";
import { cleanValues, keysFor, keySpec, type KeySpec } from "./catalog.ts";
import type { FetchLike } from "./fake-fetch.ts";
import type { CredentialStore } from "./store.ts";
import { verifyKey, type KeyResult, type VerifyContext } from "./verify.ts";

export const KEYS_CHECK = ".chainsaw/keys-check.json";

const resultSchema = z.object({ ok: z.boolean(), detail: z.string(), checkedAt: z.string() });
export const keysCheckSchema = z.object({ results: z.record(z.string(), resultSchema) });
export type KeysCheck = z.infer<typeof keysCheckSchema>;
export type CheckedKey = z.infer<typeof resultSchema>;

const NO_KEY = "Make this computer's key first: it locks the app's keys.";

export interface KeysOptions {
  root: string;
  /** Where this computer's age key is kept (the OS keychain; tests pass a memory store). */
  store: CredentialStore;
  /** Where the key's public facts are kept (`~/.chainsaw` unless CHAINSAW_HOME says otherwise). */
  home?: string;
  fetch?: FetchLike;
}

/** The app's own GitHub repository from `origin`, if it isn't the template's. */
export async function appRepo(root: string): Promise<VerifyContext["repo"]> {
  const origin = await execa("git", ["remote", "get-url", "origin"], { cwd: root }).then(
    (r) => r.stdout,
    () => "",
  );
  const full = gitHubRepoOf(origin);
  if (!full || full.toLowerCase() === TEMPLATE_REPO.toLowerCase()) return null;
  const [owner = "", name = ""] = full.split("/");
  return { owner, name };
}

/** A key's values, when every field is saved. */
function valuesFor(spec: KeySpec, all: Record<string, string>): Record<string, string> | null {
  const own: Record<string, string> = {};
  for (const field of spec.fields) {
    const value = all[field.name];
    if (value === undefined) return null;
    own[field.name] = value;
  }
  return own;
}

export function createKeys({ root, store, home, fetch = globalThis.fetch }: KeysOptions) {
  const age: AgeKey = createAgeKey({ store, ...(home === undefined ? {} : { home }) });

  async function values(): Promise<Record<string, string>> {
    const secret = await age.secret();
    if (!secret) throw new KeysError(NO_KEY);
    return readKeysFile(root, secret);
  }

  /** The last results, for keys still saved. No results while the keys can't be opened. */
  async function readCheck(): Promise<KeysCheck> {
    let check: KeysCheck;
    try {
      check = keysCheckSchema.parse(JSON.parse(await readFile(join(root, KEYS_CHECK), "utf8")));
    } catch {
      return { results: {} };
    }
    const saved = await values().catch(() => null);
    if (!saved) return { results: {} };
    return {
      results: Object.fromEntries(
        Object.entries(check.results).filter(([id]) => {
          const spec = keySpec(id);
          return spec !== undefined && valuesFor(spec, saved) !== null;
        }),
      ),
    };
  }

  /** Saves and checks run one at a time, so no write or result overwrites a newer one. */
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  }

  async function record(results: Record<string, KeyResult>): Promise<KeysCheck> {
    const check = await readCheck();
    const checkedAt = new Date().toISOString();
    for (const [id, result] of Object.entries(results)) {
      check.results[id] = { ...result, checkedAt };
    }
    const path = join(root, KEYS_CHECK);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, `${JSON.stringify(check, null, 2)}\n`);
    await rename(`${path}.tmp`, path);
    return check;
  }

  const context = async (config: AppConfig): Promise<VerifyContext> => ({
    fetch,
    config,
    repo: await appRepo(root),
  });

  return {
    /** This computer's age key: make it, restore it, confirm its recovery copy is saved. */
    age,
    readCheck,

    /** Where this computer's key is kept. */
    storedIn: async (): Promise<CredentialStore["kind"]> => (await store.where()) ?? store.kind,

    /** Names of the app's saved keys (no values). */
    async stored(): Promise<string[]> {
      return Object.keys(await values());
    },

    /**
     * One saved key's values, for this process's own calls (never sent to the page or logged).
     * Null when any of the key's fields is missing.
     */
    async read(id: string): Promise<Record<string, string> | null> {
      const spec = keySpec(id);
      return spec ? valuesFor(spec, await values()) : null;
    },

    /** Saves one key's values into the app's keys file, then checks it. */
    save(id: string, input: Record<string, string>, config: AppConfig): Promise<KeyResult> {
      const spec = keySpec(id);
      if (!spec) throw new Error(`There's no key called ${id}.`);
      const clean = cleanValues(spec, input);
      return serial(async () => {
        const secret = await age.secret();
        if (!secret) throw new KeysError(NO_KEY);
        await writeKeysFile(root, secret, { ...(await readKeysFile(root, secret)), ...clean });
        const result = await verifyKey(id, clean, await context(config));
        await record({ [id]: result });
        return result;
      });
    },

    /** Checks every key the app needs that's saved. */
    checkAll: (config: AppConfig): Promise<KeysCheck> =>
      serial(async () => {
        const saved = await values();
        const ctx = await context(config);
        const results: Record<string, KeyResult> = {};
        for (const spec of keysFor(config)) {
          const own = valuesFor(spec, saved);
          if (own) results[spec.id] = await verifyKey(spec.id, own, ctx);
        }
        return record(results);
      }),
  };
}

export type KeysService = ReturnType<typeof createKeys>;
