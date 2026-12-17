// The Keys step's logic, shared by the Assistant and `chainsaw keys` (docs/adr/0042, 0043): this
// computer's age key, saving a key into the app's file in the central store, and checking keys.
// No key value is returned to a caller outside this process, logged, or written unencrypted.
import { appendFile, readFile } from "node:fs/promises";
import { execa } from "execa";
import { z } from "zod";
import { gitHubRepoOf, TEMPLATE_REPO, type AppConfig } from "@chainsaw/config/app";
import {
  createAgeKey,
  KeysError,
  readKeysFile,
  writeAtomic,
  writeKeysFile,
  type AgeKey,
} from "./age-key.ts";
import { cleanValues, keysFor, keySpec, type KeySpec } from "./catalog.ts";
import type { FetchLike } from "./fake-fetch.ts";
import { createKeyStore, findSyncFolders, type AppOwner, type KeyStore } from "./key-store.ts";
import type { CredentialStore } from "./store.ts";
import { verifyKey, type KeyResult, type VerifyContext } from "./verify.ts";

const resultSchema = z.object({ ok: z.boolean(), detail: z.string(), checkedAt: z.string() });
export const keysCheckSchema = z.object({ results: z.record(z.string(), resultSchema) });
export type KeysCheck = z.infer<typeof keysCheckSchema>;
export type CheckedKey = z.infer<typeof resultSchema>;

const NO_KEY = "Make this computer's key first: it locks the app's keys.";

export interface KeysOptions {
  root: string;
  /** Where this computer's age key is kept (the OS keychain; tests pass a memory store). */
  store: CredentialStore;
  /** `~/.chainsaw` unless CHAINSAW_HOME says otherwise: the key's public facts and the key store. */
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
  const keyStore: KeyStore = createKeyStore(home === undefined ? {} : { home });
  const owner = async (): Promise<AppOwner> => {
    const repo = await appRepo(root);
    return { repo: repo ? `${repo.owner}/${repo.name}` : null, root };
  };

  /** The app's file, once its slug is known to be its own. Brings in a 0042 file first. */
  async function own(slug: string) {
    await keyStore.adopt(root, slug);
    const who = await owner();
    const taken = await keyStore.takenBy(slug, who);
    if (taken) {
      throw new KeysError(
        `Another app on this computer (${taken}) is called ${slug}: give this one a different short name on the Details step.`,
      );
    }
    return { ...(await keyStore.paths(slug)), who };
  }

  async function secretOrThrow(): Promise<string> {
    const secret = await age.secret();
    if (!secret) throw new KeysError(NO_KEY);
    return secret;
  }

  async function values(slug: string): Promise<Record<string, string>> {
    const secret = await secretOrThrow();
    return readKeysFile((await own(slug)).keys, secret);
  }

  /** The last results, for keys still saved. No results while the keys can't be opened. */
  async function readCheck(slug: string): Promise<KeysCheck> {
    const saved = await values(slug).catch(() => null);
    if (!saved) return { results: {} };
    let check: KeysCheck;
    try {
      check = keysCheckSchema.parse(
        JSON.parse(await readFile((await keyStore.paths(slug)).check, "utf8")),
      );
    } catch {
      return { results: {} };
    }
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

  async function record(slug: string, results: Record<string, KeyResult>): Promise<KeysCheck> {
    const check = await readCheck(slug);
    const checkedAt = new Date().toISOString();
    for (const [id, result] of Object.entries(results)) {
      check.results[id] = { ...result, checkedAt };
    }
    await writeAtomic((await keyStore.paths(slug)).check, `${JSON.stringify(check, null, 2)}\n`);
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

    /** Where the store is, whether it's synced, and any conflicted copies of this app's file. */
    async location(slug: string) {
      return {
        dir: await keyStore.dir(),
        synced: await keyStore.synced(),
        conflicts: await keyStore.conflicts(slug),
      };
    },

    syncFolders: () => findSyncFolders(),

    /** Moves the whole store (every app's file) into a synced folder, or back with null. */
    moveStore: (target: string | null) =>
      serial(async () => keyStore.move(target, await secretOrThrow())),

    resolveConflict: (slug: string, name: string, keep: "this" | "other") =>
      serial(async () => keyStore.resolve(slug, name, keep, await secretOrThrow())),

    /** Another app on this computer already uses this slug (its repository or folder), or null. */
    takenBy: async (slug: string) => keyStore.takenBy(slug, await owner()),

    /** The app's slug changed: its files follow. */
    renameApp: (from: string, to: string) =>
      serial(async () => keyStore.rename(from, to, await owner())),

    /** Names of the app's saved keys (no values). */
    async stored(slug: string): Promise<string[]> {
      return Object.keys(await values(slug));
    },

    /**
     * One saved key's values, for this process's own calls (never sent to the page or logged).
     * Null when any of the key's fields is missing.
     */
    async read(slug: string, id: string): Promise<Record<string, string> | null> {
      const spec = keySpec(id);
      return spec ? valuesFor(spec, await values(slug)) : null;
    },

    /** Any saved value by name, bootstrap or generated (provisioning's own calls; never logged). */
    async value(slug: string, name: string): Promise<string | undefined> {
      const found = (await values(slug))[name];
      return found === "" ? undefined : found;
    },

    /** Saves values provisioning generated (the deploy key, host keys) into the app's file. */
    saveValues(config: AppConfig, input: Record<string, string>): Promise<void> {
      return serial(async () => {
        const secret = await secretOrThrow();
        const file = await own(config.slug);
        await keyStore.claim(config.slug, file.who);
        await writeKeysFile(file.keys, secret, {
          ...(await readKeysFile(file.keys, secret)),
          ...input,
        });
      });
    },

    /** Appends one line to the app's provision log, next to its keys file (docs/adr/0047). */
    async log(slug: string, line: string): Promise<void> {
      const { log } = await own(slug);
      await appendFile(log, `${new Date().toISOString()} ${line}\n`);
    },

    /** Saves one key's values into the app's keys file, then checks it. */
    save(id: string, input: Record<string, string>, config: AppConfig): Promise<KeyResult> {
      const spec = keySpec(id);
      if (!spec) throw new Error(`There's no key called ${id}.`);
      const clean = cleanValues(spec, input);
      return serial(async () => {
        const secret = await secretOrThrow();
        const file = await own(config.slug);
        await keyStore.claim(config.slug, file.who);
        await writeKeysFile(file.keys, secret, {
          ...(await readKeysFile(file.keys, secret)),
          ...clean,
        });
        const result = await verifyKey(id, clean, await context(config));
        await record(config.slug, { [id]: result });
        return result;
      });
    },

    /** Checks every key the app needs that's saved. */
    checkAll: (config: AppConfig): Promise<KeysCheck> =>
      serial(async () => {
        const saved = await values(config.slug);
        const ctx = await context(config);
        const results: Record<string, KeyResult> = {};
        for (const spec of keysFor(config)) {
          const own = valuesFor(spec, saved);
          if (own) results[spec.id] = await verifyKey(spec.id, own, ctx);
        }
        return record(config.slug, results);
      }),
  };
}

export type KeysService = ReturnType<typeof createKeys>;
