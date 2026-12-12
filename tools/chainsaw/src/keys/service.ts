// The Keys step's logic, shared by the Assistant and `chainsaw keys` (docs/adr/0039): the
// Infisical connection, saving a key, and checking keys. No key value is returned or written to disk.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execa } from "execa";
import { z } from "zod";
import { gitHubRepoOf, TEMPLATE_REPO, type AppConfig } from "@chainsaw/config/app";
import { cleanValues, keysFor, keySpec } from "./catalog.ts";
import type { FetchLike } from "./fake-fetch.ts";
import {
  createInfisical,
  infisicalIdentitySchema,
  readProjectFile,
  writeProjectFile,
  type InfisicalClient,
  type InfisicalIdentity,
} from "./infisical.ts";
import type { CredentialStore } from "./store.ts";
import { verifyKey, type KeyResult, type VerifyContext } from "./verify.ts";

export const KEYS_CHECK = ".chainsaw/keys-check.json";

const resultSchema = z.object({ ok: z.boolean(), detail: z.string(), checkedAt: z.string() });
/** Results belong to one Infisical project: another project starts with none. */
export const keysCheckSchema = z.object({
  projectId: z.string().optional(),
  results: z.record(z.string(), resultSchema),
});
export type KeysCheck = z.infer<typeof keysCheckSchema>;
export type CheckedKey = z.infer<typeof resultSchema>;

export class NotConnectedError extends Error {
  constructor() {
    super("Connect Infisical first: the keys are saved there.");
    this.name = "NotConnectedError";
  }
}

export interface Connection {
  domain: string;
  projectId: string;
  /** Where the identity is kept on this computer. */
  storedIn: CredentialStore["kind"];
}

export interface KeysOptions {
  root: string;
  store: CredentialStore;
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

export function createKeys({ root, store, fetch = globalThis.fetch }: KeysOptions) {
  async function identity(): Promise<InfisicalIdentity | null> {
    const raw = await store.get().catch(() => null);
    if (!raw) return null;
    try {
      return infisicalIdentitySchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  async function connected(): Promise<{ client: InfisicalClient; projectId: string } | null> {
    const id = await identity();
    const project = await readProjectFile(root);
    if (!id || !project) return null;
    return { client: createInfisical(id, { fetch }), projectId: project.projectId };
  }

  async function readCheck(): Promise<KeysCheck> {
    const project = await readProjectFile(root);
    try {
      const check = keysCheckSchema.parse(
        JSON.parse(await readFile(join(root, KEYS_CHECK), "utf8")),
      );
      if (project && check.projectId === project.projectId) return check;
    } catch {
      // No results yet.
    }
    return { ...(project ? { projectId: project.projectId } : {}), results: {} };
  }

  /** Saves and checks run one at a time, so no result overwrites a newer one. */
  let queue: Promise<unknown> = Promise.resolve();
  function serial<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  }

  async function record(
    projectId: string,
    results: Record<string, KeyResult>,
    gone: readonly string[] = [],
  ): Promise<KeysCheck> {
    const check = await readCheck();
    check.projectId = projectId;
    const checkedAt = new Date().toISOString();
    for (const [id, result] of Object.entries(results)) {
      check.results[id] = { ...result, checkedAt };
    }
    check.results = Object.fromEntries(
      Object.entries(check.results).filter(([id]) => !gone.includes(id)),
    );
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
    readCheck,

    async connection(): Promise<Connection | null> {
      const id = await identity();
      const project = await readProjectFile(root);
      return id && project
        ? {
            domain: id.domain,
            projectId: project.projectId,
            storedIn: (await store.where()) ?? store.kind,
          }
        : null;
    },

    /** Signs in, finds or makes the app's project and its bootstrap folder, then keeps the identity. */
    async connect(input: InfisicalIdentity, app: Pick<AppConfig, "slug" | "name">) {
      const id = infisicalIdentitySchema.parse(input);
      const client = createInfisical(id, { fetch });
      await client.login();
      const project = await client.findOrCreateProject(app.slug, app.name);
      await client.ensureFolder(project.id);
      await store.set(JSON.stringify(id));
      await writeProjectFile(root, { domain: id.domain, projectId: project.id });
      return project;
    },

    /** Forgets the identity on this computer. The project and its keys stay in Infisical. */
    async forget() {
      await store.delete();
    },

    /** Names of the keys saved in Infisical (no values). */
    async stored(): Promise<string[]> {
      const c = await connected();
      return c ? c.client.names(c.projectId) : [];
    },

    /**
     * One saved key's values, for this process's own calls (never sent to the page or logged).
     * Null when Infisical isn't connected or any of the key's fields is missing.
     */
    async read(id: string): Promise<Record<string, string> | null> {
      const spec = keySpec(id);
      const c = await connected();
      if (!spec || !c) return null;
      const names = spec.fields.map((f) => f.name);
      const values = await c.client.values(c.projectId, names);
      const own: Record<string, string> = {};
      for (const name of names) {
        const value = values[name];
        if (value === undefined) return null;
        own[name] = value;
      }
      return own;
    },

    /** Saves one key's values to Infisical, then checks it. */
    save(id: string, values: Record<string, string>, config: AppConfig): Promise<KeyResult> {
      const spec = keySpec(id);
      if (!spec) throw new Error(`There's no key called ${id}.`);
      const clean = cleanValues(spec, values);
      return serial(async () => {
        const c = await connected();
        if (!c) throw new NotConnectedError();
        await c.client.upsert(c.projectId, clean);
        const result = await verifyKey(id, clean, await context(config));
        await record(c.projectId, { [id]: result });
        return result;
      });
    },

    /** Checks every key the app needs that's saved in Infisical. */
    checkAll: (config: AppConfig): Promise<KeysCheck> =>
      serial(async () => {
        const c = await connected();
        if (!c) throw new NotConnectedError();
        const specs = keysFor(config);
        const values = await c.client.values(
          c.projectId,
          specs.flatMap((s) => s.fields.map((f) => f.name)),
        );
        const ctx = await context(config);
        const results: Record<string, KeyResult> = {};
        const gone: string[] = [];
        for (const spec of specs) {
          const own = Object.fromEntries(
            spec.fields.flatMap((f) =>
              values[f.name] === undefined ? [] : [[f.name, values[f.name]]],
            ),
          ) as Record<string, string>;
          if (Object.keys(own).length < spec.fields.length) {
            gone.push(spec.id);
            continue;
          }
          results[spec.id] = await verifyKey(spec.id, own, ctx);
        }
        return record(c.projectId, results, gone);
      }),
  };
}

export type KeysService = ReturnType<typeof createKeys>;
