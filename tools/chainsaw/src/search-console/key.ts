// The Search Console reader's service-account key (docs/adr/0038). Kept git-ignored under
// .chainsaw/secrets until the secrets manager exists. Never print it, log it or send it back.
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";

export const KEY_FILE = ".chainsaw/secrets/search-console-key.json";
const MAX_KEY_BYTES = 20_000;

export const serviceAccountKeySchema = z.object({
  type: z.literal("service_account"),
  project_id: z.string().min(1),
  client_email: z.email(),
  private_key: z.string().startsWith("-----BEGIN PRIVATE KEY-----"),
  token_uri: z.url().optional(),
});
export type ServiceAccountKey = z.infer<typeof serviceAccountKeySchema>;

export type KeyFileReason = "not-json" | "oauth-client" | "not-service-account" | "too-big";

const MESSAGES: Record<KeyFileReason, string> = {
  "not-json":
    "That file isn't a Google key file (it isn't JSON). Choose the .json file Google downloaded.",
  "oauth-client":
    "This is a sign-in (OAuth) file, not a service-account key. In Google Cloud open the service account, then Keys → Add key → JSON.",
  "not-service-account":
    "This isn't a service-account key. In Google Cloud open the service account, then Keys → Add key → JSON.",
  "too-big":
    "That file is too big to be a Google key file. Choose the .json file Google downloaded.",
};

export class KeyFileError extends Error {
  readonly reason: KeyFileReason;
  constructor(reason: KeyFileReason) {
    super(MESSAGES[reason]);
    this.name = "KeyFileError";
    this.reason = reason;
  }
}

/** Checks a key file's text. Errors name the mistake and never repeat the file. */
export function parseKey(raw: string): ServiceAccountKey {
  if (raw.length > MAX_KEY_BYTES) throw new KeyFileError("too-big");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new KeyFileError("not-json");
  }
  if (typeof json === "object" && json !== null && ("installed" in json || "web" in json)) {
    throw new KeyFileError("oauth-client");
  }
  const parsed = serviceAccountKeySchema.safeParse(json);
  if (!parsed.success) throw new KeyFileError("not-service-account");
  return parsed.data;
}

/** The saved key, or null when there's none. Throws KeyFileError when the saved file is broken. */
export async function readKey(root: string): Promise<ServiceAccountKey | null> {
  let raw: string;
  try {
    raw = await readFile(join(root, KEY_FILE), "utf8");
  } catch {
    return null;
  }
  return parseKey(raw);
}

export async function saveKey(root: string, raw: string): Promise<ServiceAccountKey> {
  const key = parseKey(raw);
  const file = join(root, KEY_FILE);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, raw, { mode: 0o600 });
  await chmod(file, 0o600); // writeFile's mode only applies to a new file
  return key;
}

export async function forgetKey(root: string): Promise<void> {
  await rm(join(root, KEY_FILE), { force: true });
}
