// Where the Infisical machine identity lives on this computer (docs/adr/0039): the OS keychain,
// or a file only the owner can read when there's no keychain (headless Linux).
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type StoreKind = "keychain" | "file" | "memory";

export interface CredentialStore {
  readonly kind: StoreKind;
  get(): Promise<string | null>;
  set(value: string): Promise<void>;
  delete(): Promise<void>;
  /** Which store holds the value now, or null when none does. */
  where(): Promise<StoreKind | null>;
}

export const KEYCHAIN_SERVICE = "chainsaw";
export const KEYCHAIN_ACCOUNT = "infisical";
export const FALLBACK_FILE = join(homedir(), ".chainsaw", "infisical.json");

export interface KeyringEntry {
  getPassword(): string | null | undefined;
  setPassword(value: string): void;
  deletePassword(): boolean;
}

export type MakeEntry = (
  service: string,
  account: string,
  options: { linux: { store: "secret-service" } },
) => KeyringEntry | Promise<KeyringEntry>;

/**
 * On Linux, require Secret Service: without it @napi-rs/keyring falls back to the kernel keyring,
 * which forgets everything at reboot. Requiring it makes a missing one throw, so the file is used.
 */
const LINUX = { linux: { store: "secret-service" as const } };

const realEntry: MakeEntry = async (service, account, options) => {
  const { Entry } = await import("@napi-rs/keyring");
  return new Entry(service, account, options);
};

const whereOf = (store: Pick<CredentialStore, "get" | "kind">) => async () =>
  (await store.get().catch(() => null)) === null ? null : store.kind;

export function keychainStore(
  service = KEYCHAIN_SERVICE,
  account = KEYCHAIN_ACCOUNT,
  make: MakeEntry = realEntry,
): CredentialStore {
  const entry = () => Promise.resolve(make(service, account, LINUX));
  const store = {
    kind: "keychain" as const,
    async get() {
      return (await entry()).getPassword() ?? null;
    },
    async set(value: string) {
      (await entry()).setPassword(value);
    },
    async delete() {
      const e = await entry();
      try {
        e.deletePassword();
      } catch {
        // Nothing stored: already gone.
      }
    },
  };
  return { ...store, where: whereOf(store) };
}

export function fileStore(path = FALLBACK_FILE): CredentialStore {
  const store = {
    kind: "file" as const,
    async get() {
      try {
        return await readFile(path, "utf8");
      } catch {
        return null;
      }
    },
    async set(value: string) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, value, { mode: 0o600 });
      await chmod(path, 0o600);
    },
    async delete() {
      await rm(path, { force: true });
    },
  };
  return { ...store, where: whereOf(store) };
}

export function memoryStore(initial: string | null = null): CredentialStore {
  let value = initial;
  const store = {
    kind: "memory" as const,
    get: () => Promise.resolve(value),
    set: (v: string) => {
      value = v;
      return Promise.resolve();
    },
    delete: () => {
      value = null;
      return Promise.resolve();
    },
  };
  return { ...store, where: whereOf(store) };
}

/**
 * The keychain first, the file when the keychain can't keep it. Each call asks again, so a keychain
 * that's locked for a moment never hides a value kept in either place.
 */
export function layeredStore(keychain: CredentialStore, file: CredentialStore): CredentialStore {
  const fromKeychain = () => keychain.get().catch(() => null);
  return {
    kind: keychain.kind,
    async get() {
      return (await fromKeychain()) ?? file.get();
    },
    async set(value) {
      try {
        await keychain.set(value);
        if ((await keychain.get()) === value) {
          await file.delete();
          return;
        }
      } catch {
        // No working keychain here: the owner-only file keeps it.
      }
      await file.set(value);
    },
    async delete() {
      await keychain.delete().catch(() => undefined);
      await file.delete();
    },
    async where() {
      if ((await fromKeychain()) !== null) return keychain.kind;
      return (await file.get()) === null ? null : file.kind;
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

/** The keychain when it works, otherwise the owner-only file; asked afresh every time. */
export function defaultStore(): Promise<CredentialStore> {
  return Promise.resolve(layeredStore(keychainStore(), fileStore()));
}
