import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateIdentity } from "age-encryption";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAgeKey, KeysError, readKeysFile, writeKeysFile } from "./age-key.ts";
import { memoryStore } from "./store.ts";

let root = "";
let home = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "age-root-"));
  home = await mkdtemp(join(tmpdir(), "age-home-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(home, { recursive: true, force: true });
});

describe("this computer's age key", () => {
  it("makes one key, keeps it in the keychain, and hands over the recovery key once", async () => {
    const store = memoryStore();
    const age = createAgeKey({ store, home });
    expect(await age.status()).toEqual({ recipient: null, recoveryConfirmed: false });
    const recovery = await age.create();
    expect(recovery).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]+$/);
    expect(await store.get()).toBe(recovery);
    const status = await age.status();
    expect(status.recipient).toMatch(/^age1[0-9a-z]+$/);
    expect(status.recoveryConfirmed).toBe(false);
    await expect(age.create()).rejects.toThrow(
      "This computer already has a key: restore a recovery key to replace it.",
    );
  });

  it("remembers that the recovery key was saved, for that key only", async () => {
    const age = createAgeKey({ store: memoryStore(), home });
    await age.create();
    await age.confirmRecovery();
    expect((await age.status()).recoveryConfirmed).toBe(true);
    // A key restored from its recovery copy is, by definition, saved somewhere.
    const other = await generateIdentity();
    await age.restore(`  ${other}\n`);
    expect(await age.status()).toMatchObject({ recoveryConfirmed: true });
    expect((await age.status()).recipient).not.toBeNull();
  });

  it("refuses something that isn't a recovery key", async () => {
    const age = createAgeKey({ store: memoryStore(), home });
    await expect(age.restore("age1notthesecret")).rejects.toThrow(
      "That isn't a recovery key: it starts with AGE-SECRET-KEY-1.",
    );
    await expect(age.restore("AGE-SECRET-KEY-1NOPE")).rejects.toBeInstanceOf(KeysError);
  });
});

describe("an app's keys file", () => {
  it("is encrypted, opens with the key, and is replaced in one step", async () => {
    const secret = await generateIdentity();
    await writeKeysFile(join(root, "app.age"), secret, {
      HCLOUD_TOKEN: "good-h",
      GITHUB_TOKEN: "good-g",
    });
    const raw = await readFile(join(root, "app.age"), "utf8");
    expect(raw.startsWith("age-encryption.org/v1")).toBe(true);
    expect(raw).not.toContain("good-h");
    expect(raw).not.toContain("HCLOUD_TOKEN");
    expect(await readKeysFile(join(root, "app.age"), secret)).toEqual({
      HCLOUD_TOKEN: "good-h",
      GITHUB_TOKEN: "good-g",
    });
    expect((await readdir(root)).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("is empty before anything is saved", async () => {
    expect(await readKeysFile(join(root, "app.age"), await generateIdentity())).toEqual({});
  });

  it("says plainly when this computer's key can't open it", async () => {
    await writeKeysFile(join(root, "app.age"), await generateIdentity(), { A: "b" });
    await expect(readKeysFile(join(root, "app.age"), await generateIdentity())).rejects.toThrow(
      "This computer's key can't open this app's keys: restore the recovery key they were saved with.",
    );
  });
});
