// Where the Infisical machine identity lives on this computer (docs/adr/0039): the OS keychain,
// or a file only the owner can read when there's no keychain (headless Linux).
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface CredentialStore {
  readonly kind: "keychain" | "file" | "memory";
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  delete(): Promise<void>;
}

export const KEYCHAIN_SERVICE = "chainsaw";
export const KEYCHAIN_ACCOUNT = "infisical";
export const FALLBACK_FILE = join(homedir(), ".chainsaw", "infisical.json");

interface KeyringEntry {
  getPassword(): string | null | undefined;
  setPassword(value: string): void;
  deletePassword(): boolean;
}

async function loadEntry(service: string, account: string): Promise<KeyringEntry> {
  const { Entry } = await import("@napi-rs/keyring");
  return new Entry(service, account);
}

export function keychainStore(
  service = KEYCHAIN_SERVICE,
  account = KEYCHAIN_ACCOUNT,
): CredentialStore {
  return {
    kind: "keychain",
    async get() {
      return (await loadEntry(service, account)).getPassword() ?? null;
    },
    async set(value) {
      (await loadEntry(service, account)).setPassword(value);
    },
    async delete() {
      const entry = await loadEntry(service, account);
      try {
        entry.deletePassword();
      } catch {
        // Nothing stored: already gone.
      }
    },
  };
}

export function fileStore(path = FALLBACK_FILE): CredentialStore {
  return {
    kind: "file",
    async get() {
      try {
        return await readFile(path, "utf8");
      } catch {
        return null;
      }
    },
    async set(value) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, value, { mode: 0o600 });
      await chmod(path, 0o600);
    },
    async delete() {
      await rm(path, { force: true });
    },
  };
}

export function memoryStore(initial: string | null = null): CredentialStore {
  let value = initial;
  return {
    kind: "memory",
    get: () => Promise.resolve(value),
    set: (v) => {
      value = v;
      return Promise.resolve();
    },
    delete: () => {
      value = null;
      return Promise.resolve();
    },
  };
}

/** Writes, reads back and deletes a throwaway entry: proves the keychain works here. */
export async function keychainWorks(
  store = keychainStore(KEYCHAIN_SERVICE, "chainsaw-keychain-test"),
): Promise<boolean> {
  try {
    const probe = `probe-${String(Date.now())}`;
    await store.set(probe);
    const back = await store.get();
    await store.delete();
    return back === probe;
  } catch {
    return false;
  }
}

/** The keychain when it works on this computer, otherwise the owner-only file. */
export async function defaultStore(): Promise<CredentialStore> {
  return (await keychainWorks()) ? keychainStore() : fileStore();
}
