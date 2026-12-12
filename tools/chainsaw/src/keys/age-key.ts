// Where an app's bootstrap keys live (docs/adr/0042): one age-encrypted file in the app's own folder,
// opened with this computer's age key. The age key is the only thing apps share; it lives in the OS
// keychain, and its recovery copy is the owner's to keep.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { Decrypter, Encrypter, generateIdentity, identityToRecipient } from "age-encryption";
import { z } from "zod";
import type { CredentialStore } from "./store.ts";

/** The app's keys, encrypted. Git-ignored with the rest of `.chainsaw/`. */
export const KEYS_FILE = ".chainsaw/keys.age";
/** Public facts about this computer's key (no secret): which key, and whether its copy is saved. */
const AGE_STATE = "age.json";

/** A problem the owner can fix, as one plain sentence. */
export class KeysError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KeysError";
  }
}

export const chainsawHome = () => process.env.CHAINSAW_HOME ?? join(homedir(), ".chainsaw");

const stateSchema = z.object({ recipient: z.string(), recoveryConfirmed: z.boolean() });

export interface AgeKeyStatus {
  /** The key's public half (`age1…`), or null before there's a key. */
  recipient: string | null;
  /** The owner said the recovery key is kept somewhere safe. */
  recoveryConfirmed: boolean;
}

async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, data, { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

async function recipientOf(secret: string): Promise<string> {
  try {
    return await identityToRecipient(secret);
  } catch {
    throw new KeysError("That isn't a recovery key: it starts with AGE-SECRET-KEY-1.");
  }
}

export function createAgeKey({
  store,
  home = chainsawHome(),
}: {
  store: CredentialStore;
  home?: string;
}) {
  const statePath = join(home, AGE_STATE);

  async function readState(): Promise<z.infer<typeof stateSchema> | null> {
    try {
      return stateSchema.parse(JSON.parse(await readFile(statePath, "utf8")));
    } catch {
      return null;
    }
  }

  async function secret(): Promise<string | null> {
    return store.get().catch(() => null);
  }

  async function keep(key: string, recoveryConfirmed: boolean): Promise<void> {
    const recipient = await recipientOf(key);
    await store.set(key);
    await writeAtomic(statePath, `${JSON.stringify({ recipient, recoveryConfirmed }, null, 2)}\n`);
  }

  return {
    secret,

    async status(): Promise<AgeKeyStatus> {
      const key = await secret();
      if (!key) return { recipient: null, recoveryConfirmed: false };
      const recipient = await recipientOf(key);
      const state = await readState();
      return {
        recipient,
        recoveryConfirmed: state?.recipient === recipient && state.recoveryConfirmed,
      };
    },

    /** Makes this computer's key. Returns it once, as the recovery key for the owner to keep. */
    async create(): Promise<string> {
      if (await secret()) {
        throw new KeysError(
          "This computer already has a key: restore a recovery key to replace it.",
        );
      }
      const key = await generateIdentity();
      await keep(key, false);
      return key;
    },

    /** Puts a saved recovery key on this computer (a new computer, or after a reinstall). */
    async restore(input: string): Promise<void> {
      const key = input.trim();
      if (!/^AGE-SECRET-KEY-1[0-9A-Z]+$/.test(key)) {
        throw new KeysError("That isn't a recovery key: it starts with AGE-SECRET-KEY-1.");
      }
      await keep(key, true);
    },

    async confirmRecovery(): Promise<void> {
      const key = await secret();
      if (!key) throw new KeysError("Make this computer's key first.");
      await keep(key, true);
    },
  };
}

export type AgeKey = ReturnType<typeof createAgeKey>;

const valuesSchema = z.object({ version: z.literal(1), values: z.record(z.string(), z.string()) });

/** The app's saved keys. Empty before the first save. */
export async function readKeysFile(root: string, secret: string): Promise<Record<string, string>> {
  let data: Uint8Array;
  try {
    data = await readFile(join(root, KEYS_FILE));
  } catch {
    return {};
  }
  const decrypter = new Decrypter();
  decrypter.addIdentity(secret);
  let text: string;
  try {
    text = await decrypter.decrypt(data, "text");
  } catch {
    throw new KeysError(
      "This computer's key can't open this app's keys: restore the recovery key they were saved with.",
    );
  }
  return valuesSchema.parse(JSON.parse(text)).values;
}

/** Replaces the app's keys file with these values, encrypted to this computer's key. */
export async function writeKeysFile(
  root: string,
  secret: string,
  values: Record<string, string>,
): Promise<void> {
  const encrypter = new Encrypter();
  encrypter.addRecipient(await recipientOf(secret));
  const data = await encrypter.encrypt(JSON.stringify({ version: 1, values }));
  await writeAtomic(join(root, KEYS_FILE), data);
}
