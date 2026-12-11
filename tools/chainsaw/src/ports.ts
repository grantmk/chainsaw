// Local ports per project, so several apps built from chainsaw can run on one machine at once.
// `pnpm bootstrap` gives each project its own block (defaults + n) and records it in a small
// machine-wide registry (~/.chainsaw/ports.json); `chainsaw doctor` warns about overlaps.
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { lock } from "proper-lockfile";
import { z } from "zod";

/** The .env keys that hold a local port, with the template's defaults (block 0). */
export const PORT_DEFAULTS = {
  POSTGRES_PORT: 5432,
  MAILPIT_SMTP_PORT: 1025,
  MAILPIT_UI_PORT: 8025,
  PORT: 3000,
  RCT_METRO_PORT: 8081,
  ASSISTANT_PORT: 4870,
  ADMIN_PORT: 5180, // admin dashboard (Vite)
  SITE_PORT: 8090, // marketing site (local WordPress)
} as const;
export type PortKey = keyof typeof PORT_DEFAULTS;
export type Ports = Record<PortKey, number>;
const PORT_KEYS = Object.keys(PORT_DEFAULTS) as PortKey[];

/** Block n: every default plus n. Block 0 is the template's ports. */
export function portBlock(n: number): Ports {
  const ports = { ...PORT_DEFAULTS } as Ports;
  for (const key of PORT_KEYS) ports[key] = PORT_DEFAULTS[key] + n;
  return ports;
}

/** The first block whose ports aren't claimed by another project and are free right now. */
export async function allocatePorts(
  taken: ReadonlySet<number>,
  isFree: (port: number) => Promise<boolean> = portFree,
  maxBlocks = 50,
): Promise<Ports> {
  for (let n = 0; n < maxBlocks; n++) {
    const ports = Object.values(portBlock(n));
    if (ports.some((p) => taken.has(p))) continue;
    if ((await Promise.all(ports.map(isFree))).every(Boolean)) return portBlock(n);
  }
  throw new Error(`No free block of local ports in the first ${String(maxBlocks)}.`);
}

export function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
      .once("error", () => {
        resolve(false);
      })
      .once("listening", () => {
        probe.close(() => {
          resolve(true);
        });
      })
      .listen(port, "127.0.0.1");
  });
}

/** Writes the ports into a .env (from .env.example), with the URLs that depend on them. */
export function applyPorts(env: string, ports: Ports): string {
  let out = env;
  for (const key of PORT_KEYS) {
    out = out.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=${String(ports[key])}`);
  }
  return out
    .replace(
      /^DATABASE_URL=(postgres:\/\/[^@]*@localhost):\d+/m,
      `DATABASE_URL=$1:${String(ports.POSTGRES_PORT)}`,
    )
    .replace(
      /^SMTP_URL=smtp:\/\/localhost:\d+/m,
      `SMTP_URL=smtp://localhost:${String(ports.MAILPIT_SMTP_PORT)}`,
    )
    .replace(/^API_URL=http:\/\/localhost:\d+/m, `API_URL=http://localhost:${String(ports.PORT)}`)
    .replace(
      /^WEB_ORIGINS=http:\/\/localhost:\d+(,http:\/\/localhost:\d+)?/m,
      `WEB_ORIGINS=http://localhost:${String(ports.RCT_METRO_PORT)},http://localhost:${String(ports.ADMIN_PORT)}`,
    );
}

/** The port keys a .env sets (missing keys fall back to the defaults, as the tools do). */
export function portsOf(env: string): Ports {
  const values = parseEnv(env);
  const ports = { ...PORT_DEFAULTS } as Ports;
  for (const key of PORT_KEYS) {
    const value = Number(values[key]);
    if (Number.isInteger(value) && value > 0) ports[key] = value;
  }
  return ports;
}

// Registry: which project (repo folder) uses which ports on this machine.
const registrySchema = z.record(z.string(), z.record(z.string(), z.number()));
type Registry = z.infer<typeof registrySchema>;

export function registryPath(): string {
  return join(process.env.CHAINSAW_HOME ?? join(homedir(), ".chainsaw"), "ports.json");
}

/**
 * One spelling per folder: on Windows git gives C:/Users/… and Node C:\Users\…, and both must name
 * the same project. resolve() turns either into the platform's own form.
 */
function folderKey(root: string): string {
  return resolve(root);
}

export async function readRegistry(path = registryPath()): Promise<Registry> {
  try {
    const raw: unknown = JSON.parse(await readFile(path, "utf8"));
    const registry = registrySchema.parse(raw);
    // Forget projects whose folder is gone.
    return Object.fromEntries(
      Object.entries(registry)
        .filter(([root]) => existsSync(root))
        .map(([root, ports]) => [folderKey(root), ports]),
    );
  } catch {
    return {};
  }
}

export async function registerPorts(root: string, ports: Ports, path = registryPath()) {
  const registry = await readRegistry(path);
  registry[folderKey(root)] = ports;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(registry, null, 2)}\n`);
}

/**
 * Picks a free block for a new project and records it. The pick and the record happen in one step,
 * so two projects set up at the same moment can't both pick the same block.
 */
export async function claimPorts(
  root: string,
  path = registryPath(),
  isFree: (port: number) => Promise<boolean> = portFree,
): Promise<Ports> {
  await mkdir(dirname(path), { recursive: true });
  const release = await lock(path, {
    realpath: false, // the registry may not exist yet
    retries: { retries: 50, minTimeout: 20, maxTimeout: 200 },
  });
  try {
    const registry = await readRegistry(path);
    const ports = await allocatePorts(takenBy(registry, root), isFree);
    await registerPorts(root, ports, path);
    return ports;
  } finally {
    await release();
  }
}

/**
 * Records the ports of a folder that already has a .env (e.g. one made before the registry existed),
 * so new projects don't pick them while that folder's services happen to be stopped.
 */
export async function registerExisting(root: string, path = registryPath()): Promise<void> {
  const envPath = join(root, ".env");
  if (existsSync(envPath))
    await registerPorts(root, portsOf(await readFile(envPath, "utf8")), path);
}

/** Forgets a folder's ports (e.g. a throwaway checkout that's about to be deleted). */
export async function unregisterPorts(root: string, path = registryPath()): Promise<void> {
  const registry = await readRegistry(path);
  const key = folderKey(root);
  if (!(key in registry)) return;
  const { [key]: _removed, ...rest } = registry;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(rest, null, 2)}\n`);
}

export function takenBy(registry: Registry, root: string): Set<number> {
  return new Set(
    Object.entries(registry)
      .filter(([other]) => folderKey(other) !== folderKey(root))
      .flatMap(([, ports]) => Object.values(ports)),
  );
}

/** Other projects whose ports overlap this one's: `chainsaw doctor` reports them. */
export function overlaps(registry: Registry, root: string, ports: Ports): string[] {
  const mine = new Set(Object.values(ports));
  return Object.entries(registry)
    .filter(([other]) => folderKey(other) !== folderKey(root))
    .flatMap(([other, theirs]) => {
      const shared = Object.values(theirs).filter((p) => mine.has(p));
      return shared.length > 0 ? [`${other} also uses port(s) ${shared.join(", ")}`] : [];
    });
}
