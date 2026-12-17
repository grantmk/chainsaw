// The central key store (docs/adr/0043): one folder per computer, `~/.chainsaw/keys` unless the
// owner moved it to a synced folder, holding one age-encrypted file per app, named by slug.
// Apps never read each other's files; `apps.json` records which app owns each slug.
import { copyFile, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { chainsawHome, KeysError, LEGACY_KEYS_FILE, readKeysFile, writeAtomic } from "./age-key.ts";

/** Which app this is: its GitHub repository once it has one, and its folder on this computer. */
export interface AppOwner {
  repo: string | null;
  root: string;
}

export interface SyncFolder {
  name: "Dropbox" | "OneDrive" | "iCloud Drive" | "Google Drive";
  path: string;
}

const settingsSchema = z.object({ keysDir: z.string().optional() }).loose();
const appsSchema = z.record(
  z.string(),
  z.object({ repo: z.string().nullable(), root: z.string() }),
);
type Apps = z.infer<typeof appsSchema>;

const LEGACY_CHECK = ".chainsaw/keys-check.json";

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}

async function isDir(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isDirectory(),
    () => false,
  );
}

async function readJson<T>(path: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  try {
    return schema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return fallback;
  }
}

/** Moves a file, across drives too. */
async function moveFile(from: string, to: string): Promise<void> {
  try {
    await rename(from, to);
  } catch {
    await copyFile(from, to);
    await rm(from);
  }
}

/** What follows the slug in a sync service's conflicted copy: something a slug can't contain. */
const isConflictTail = (tail: string) => /^[ (-]/.test(tail) && /[^a-z0-9-]/.test(tail);

export function createKeyStore({ home = chainsawHome() }: { home?: string } = {}) {
  const settingsPath = join(home, "settings.json");
  const defaultDir = join(home, "keys");

  const readSettings = () => readJson(settingsPath, settingsSchema, {});

  async function dir(): Promise<string> {
    return (await readSettings()).keysDir ?? defaultDir;
  }

  const appsPath = async () => join(await dir(), "apps.json");
  const readApps = async (): Promise<Apps> => readJson(await appsPath(), appsSchema, {});
  const writeApps = async (apps: Apps, at?: string) =>
    writeAtomic(at ?? (await appsPath()), `${JSON.stringify(apps, null, 2)}\n`);

  function sameApp(entry: Apps[string], owner: AppOwner): boolean {
    return (entry.repo !== null && entry.repo === owner.repo) || entry.root === owner.root;
  }

  async function takenBy(slug: string, owner: AppOwner): Promise<string | null> {
    const entry = (await readApps())[slug];
    if (!entry || sameApp(entry, owner)) return null;
    return entry.repo ?? entry.root;
  }

  async function refuseTaken(slug: string, owner: AppOwner): Promise<void> {
    const who = await takenBy(slug, owner);
    if (who) {
      throw new KeysError(
        `Another app on this computer (${who}) is called ${slug}: give this one a different short name on the Details step.`,
      );
    }
  }

  async function paths(slug: string) {
    const d = await dir();
    return {
      keys: join(d, `${slug}.age`),
      check: join(d, `${slug}.check.json`),
      /** What provisioning changed, one line each, no secret values (docs/adr/0047). */
      log: join(d, `${slug}.provision.log`),
    };
  }

  async function conflicts(slug: string): Promise<string[]> {
    const files = await readdir(await dir()).catch(() => []);
    return files
      .filter(
        (f) =>
          f.endsWith(".age") &&
          f !== `${slug}.age` &&
          f.startsWith(slug) &&
          isConflictTail(f.slice(slug.length, -".age".length)),
      )
      .sort();
  }

  return {
    dir,
    paths,
    takenBy,
    conflicts,

    /** The store is somewhere other than this computer's own ~/.chainsaw/keys. */
    async synced(): Promise<boolean> {
      return (await dir()) !== defaultDir;
    },

    /** Records that this app owns the slug, or refuses when another app does. */
    async claim(slug: string, owner: AppOwner): Promise<void> {
      await refuseTaken(slug, owner);
      const apps = await readApps();
      apps[slug] = { repo: owner.repo ?? apps[slug]?.repo ?? null, root: owner.root };
      await writeApps(apps);
    },

    /** The app's slug changed on the Details step: its files and claim follow. */
    async rename(from: string, to: string, owner: AppOwner): Promise<void> {
      if (from === to) return;
      await refuseTaken(to, owner);
      const [a, b] = [await paths(from), await paths(to)];
      for (const [src, dest] of [
        [a.keys, b.keys],
        [a.check, b.check],
        [a.log, b.log],
      ] as const) {
        if ((await exists(src)) && !(await exists(dest))) await moveFile(src, dest);
      }
      const { [from]: entry, ...apps } = await readApps();
      apps[to] = { repo: owner.repo ?? entry?.repo ?? null, root: owner.root };
      await writeApps(apps);
    },

    /** Settles a conflicted copy: keep this computer's file, or replace it with the other. */
    async resolve(slug: string, name: string, keep: "this" | "other", secret: string) {
      if (!(await conflicts(slug)).includes(name)) {
        throw new KeysError(`That isn't a conflicted copy of ${slug}'s keys.`);
      }
      const other = join(await dir(), name);
      if (keep === "this") {
        await rm(other);
        return;
      }
      await readKeysFile(other, secret);
      await moveFile(other, (await paths(slug)).keys);
    },

    /**
     * Moves the store into a `chainsaw` folder inside `target` (null: back to ~/.chainsaw/keys).
     * Copies, checks every copy opens, switches, then removes the originals. Where the new place
     * already has an app's file, that one is kept and the local one stays behind: `setAside`.
     */
    async move(target: string | null, secret: string): Promise<{ setAside: string[] }> {
      if (target !== null && !(await isDir(target))) {
        throw new KeysError("There's no folder at that path on this computer.");
      }
      const from = await dir();
      const to = target === null ? defaultDir : join(target, "chainsaw");
      if (from === to) return { setAside: [] };

      const files = await readdir(from).catch(() => [] as string[]);
      for (const f of files.filter((n) => n.endsWith(".age"))) {
        try {
          await readKeysFile(join(from, f), secret);
        } catch {
          throw new KeysError(
            `This computer's key can't open ${f.slice(0, -".age".length)}'s keys, so nothing was moved.`,
          );
        }
      }

      await mkdir(to, { recursive: true });
      const setAside: string[] = [];
      const copied: string[] = [];
      for (const f of files.filter((n) => n.endsWith(".age")).sort()) {
        const slug = f.slice(0, -".age".length);
        if (await exists(join(to, f))) {
          setAside.push(slug);
          continue;
        }
        await copyFile(join(from, f), join(to, f));
        await readKeysFile(join(to, f), secret);
        copied.push(f);
        for (const extra of [`${slug}.check.json`, `${slug}.provision.log`]) {
          if (files.includes(extra) && !(await exists(join(to, extra)))) {
            await copyFile(join(from, extra), join(to, extra));
            copied.push(extra);
          }
        }
      }
      const theirs = await readJson(join(to, "apps.json"), appsSchema, {});
      const ours = await readApps();
      await writeApps({ ...ours, ...theirs }, join(to, "apps.json"));

      const settings = await readSettings();
      if (target === null) delete settings.keysDir;
      else settings.keysDir = to;
      await writeAtomic(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);

      for (const f of copied) await rm(join(from, f), { force: true });
      if (setAside.length === 0) await rm(join(from, "apps.json"), { force: true });
      return { setAside };
    },

    /** Brings in the keys file 0042 kept in the app's own folder, unless the store has one. */
    async adopt(root: string, slug: string): Promise<void> {
      const legacy = join(root, LEGACY_KEYS_FILE);
      if (!(await exists(legacy))) return;
      const p = await paths(slug);
      if (await exists(p.keys)) return;
      await mkdir(await dir(), { recursive: true });
      await moveFile(legacy, p.keys);
      const check = join(root, LEGACY_CHECK);
      if ((await exists(check)) && !(await exists(p.check))) await moveFile(check, p.check);
    },
  };
}

export type KeyStore = ReturnType<typeof createKeyStore>;

async function dropboxPaths(homeDir: string, env: Record<string, string | undefined>) {
  const infos = [
    join(homeDir, ".dropbox", "info.json"),
    ...[env.APPDATA, env.LOCALAPPDATA].flatMap((d) => (d ? [join(d, "Dropbox", "info.json")] : [])),
  ];
  const info = z.record(z.string(), z.object({ path: z.string() }).loose());
  const found: string[] = [];
  for (const file of infos) {
    const parsed = await readJson(file, info, {});
    found.push(...Object.values(parsed).map((a) => a.path));
  }
  return [...found, join(homeDir, "Dropbox")];
}

async function cloudStorage(homeDir: string, prefix: string, inside = ""): Promise<string[]> {
  const base = join(homeDir, "Library", "CloudStorage");
  const names = await readdir(base).catch(() => [] as string[]);
  return names
    .filter((n) => n.startsWith(prefix))
    .sort()
    .map((n) => (inside ? join(base, n, inside) : join(base, n)));
}

/** Dropbox, OneDrive, iCloud Drive and Google Drive folders on this computer, as they're found. */
export async function findSyncFolders({
  homeDir = homedir(),
  env = process.env,
  platform = process.platform,
  driveLetters = platform === "win32" ? ["G"] : [],
}: {
  homeDir?: string;
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  /** Where Google Drive for desktop mounts on Windows. */
  driveLetters?: string[];
} = {}): Promise<SyncFolder[]> {
  const mac = platform === "darwin";
  const candidates: [SyncFolder["name"], string[]][] = [
    ["Dropbox", await dropboxPaths(homeDir, env)],
    [
      "OneDrive",
      [
        ...[env.OneDriveConsumer, env.OneDriveCommercial, env.OneDrive].flatMap((p) =>
          p ? [p] : [],
        ),
        ...(mac ? await cloudStorage(homeDir, "OneDrive") : []),
        join(homeDir, "OneDrive"),
      ],
    ],
    [
      "iCloud Drive",
      mac
        ? [join(homeDir, "Library", "Mobile Documents", "com~apple~CloudDocs")]
        : [join(homeDir, "iCloudDrive")],
    ],
    [
      "Google Drive",
      [
        ...(mac ? await cloudStorage(homeDir, "GoogleDrive-", "My Drive") : []),
        ...driveLetters.map((l) => `${l}:\\My Drive`),
        join(homeDir, "Google Drive"),
      ],
    ],
  ];
  const seen = new Set<string>();
  const found: SyncFolder[] = [];
  for (const [name, paths] of candidates) {
    for (const path of paths) {
      if (seen.has(path) || !(await isDir(path))) continue;
      seen.add(path);
      found.push({ name, path });
    }
  }
  return found;
}
