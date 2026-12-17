import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateIdentity } from "age-encryption";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LEGACY_KEYS_FILE, readKeysFile, writeKeysFile } from "./age-key.ts";
import { createKeyStore, findSyncFolders } from "./key-store.ts";

let home = "";
let elsewhere = "";
let secret = "";
const budgetly = { repo: "octo/budgetly", root: "/apps/budgetly" };
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "store-home-"));
  elsewhere = await mkdtemp(join(tmpdir(), "store-sync-"));
  secret = await generateIdentity();
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(elsewhere, { recursive: true, force: true });
});

describe("the central key store", () => {
  it("keeps one file per app, by slug, in ~/.chainsaw/keys", async () => {
    const store = createKeyStore({ home });
    expect(await store.dir()).toBe(join(home, "keys"));
    expect(await store.synced()).toBe(false);
    const paths = await store.paths("budgetly");
    expect(paths.keys).toBe(join(home, "keys", "budgetly.age"));
    expect(paths.check).toBe(join(home, "keys", "budgetly.check.json"));
    expect(paths.log).toBe(join(home, "keys", "budgetly.provision.log"));
  });

  it("lets copies of the same app share a slug and refuses it to another app", async () => {
    const store = createKeyStore({ home });
    await store.claim("budgetly", budgetly);
    // The same repository in another folder is the same app.
    await store.claim("budgetly", { repo: "octo/budgetly", root: "/elsewhere/budgetly" });
    expect(await store.takenBy("budgetly", { repo: "octo/budgetly", root: "/x" })).toBeNull();
    // A folder not yet on GitHub is known by its folder.
    await store.claim("notes", { repo: null, root: "/apps/notes" });
    expect(await store.takenBy("notes", { repo: null, root: "/apps/notes" })).toBeNull();
    // Once it has a repository, that's recorded and still matches.
    await store.claim("notes", { repo: "octo/notes", root: "/apps/notes" });
    expect(await store.takenBy("notes", { repo: "octo/notes", root: "/other" })).toBeNull();

    const other = { repo: "octo/other", root: "/apps/other" };
    expect(await store.takenBy("budgetly", other)).toBe("octo/budgetly");
    await expect(store.claim("budgetly", other)).rejects.toThrow(
      "Another app on this computer (octo/budgetly) is called budgetly: give this one a different short name on the Details step.",
    );
  });

  it("renames an app's files and its claim when its slug changes", async () => {
    const store = createKeyStore({ home });
    await store.claim("budgetly", budgetly);
    const from = await store.paths("budgetly");
    await writeKeysFile(from.keys, secret, { HCLOUD_TOKEN: "good-h" });
    await writeFile(from.check, "{}");
    await writeFile(from.log, "domain: added budgetly.app to Cloudflare\n");
    await store.rename("budgetly", "pennywise", budgetly);
    const to = await store.paths("pennywise");
    expect(await readKeysFile(to.keys, secret)).toEqual({ HCLOUD_TOKEN: "good-h" });
    expect(await readFile(to.check, "utf8")).toBe("{}");
    expect((await readdir(await store.dir())).sort()).toEqual([
      "apps.json",
      "pennywise.age",
      "pennywise.check.json",
      "pennywise.provision.log",
    ]);
    expect(await store.takenBy("budgetly", { repo: "octo/x", root: "/x" })).toBeNull();
    expect(await store.takenBy("pennywise", { repo: "octo/x", root: "/x" })).toBe("octo/budgetly");
  });

  it("won't rename onto another app's slug", async () => {
    const store = createKeyStore({ home });
    await store.claim("budgetly", budgetly);
    await store.claim("notes", { repo: "octo/notes", root: "/apps/notes" });
    await expect(store.rename("budgetly", "notes", budgetly)).rejects.toThrow(/is called notes/);
  });

  it("finds sync services' conflicted copies, and keeps the one the owner picks", async () => {
    const store = createKeyStore({ home });
    const { keys } = await store.paths("budgetly");
    const dir = await store.dir();
    await writeKeysFile(keys, secret, { A: "mine" });
    await writeKeysFile(join(dir, "budgetly (Grant's conflicted copy 2026-12-12).age"), secret, {
      A: "theirs",
    });
    await writeKeysFile(join(dir, "budgetly-DESKTOP-7Q2.age"), secret, { A: "onedrive" });
    // Another app whose slug starts the same isn't a conflict.
    await writeKeysFile(join(dir, "budgetly-pro.age"), secret, { A: "other app" });
    expect(await store.conflicts("budgetly")).toEqual([
      "budgetly (Grant's conflicted copy 2026-12-12).age",
      "budgetly-DESKTOP-7Q2.age",
    ]);
    await store.resolve("budgetly", "budgetly-DESKTOP-7Q2.age", "this", secret);
    await store.resolve(
      "budgetly",
      "budgetly (Grant's conflicted copy 2026-12-12).age",
      "other",
      secret,
    );
    expect(await store.conflicts("budgetly")).toEqual([]);
    expect(await readKeysFile(keys, secret)).toEqual({ A: "theirs" });
    await expect(store.resolve("budgetly", "budgetly-pro.age", "other", secret)).rejects.toThrow(
      "That isn't a conflicted copy of budgetly's keys.",
    );
  });

  it("moves to a synced folder: copies, checks each opens, switches, then removes the originals", async () => {
    const store = createKeyStore({ home });
    await store.claim("budgetly", budgetly);
    await writeKeysFile((await store.paths("budgetly")).keys, secret, { A: "1" });
    await writeFile((await store.paths("budgetly")).check, "{}");
    await writeFile((await store.paths("budgetly")).log, "firewall: made it\n");
    const result = await store.move(elsewhere, secret);
    expect(result.setAside).toEqual([]);
    expect(await readFile((await store.paths("budgetly")).log, "utf8")).toBe("firewall: made it\n");
    expect(await store.dir()).toBe(join(elsewhere, "chainsaw"));
    expect(await store.synced()).toBe(true);
    expect(await readKeysFile((await store.paths("budgetly")).keys, secret)).toEqual({ A: "1" });
    expect(await readdir(join(home, "keys"))).toEqual([]);
    expect(await store.takenBy("budgetly", { repo: "octo/x", root: "/x" })).toBe("octo/budgetly");
    // And back to this computer.
    await store.move(null, secret);
    expect(await store.dir()).toBe(join(home, "keys"));
    expect(await readKeysFile((await store.paths("budgetly")).keys, secret)).toEqual({ A: "1" });
  });

  it("keeps the synced folder's copy when another computer put one there, and says so", async () => {
    const store = createKeyStore({ home });
    await store.claim("budgetly", budgetly);
    await writeKeysFile((await store.paths("budgetly")).keys, secret, { A: "local" });
    await writeKeysFile((await store.paths("notes")).keys, secret, { B: "local" });
    await mkdir(join(elsewhere, "chainsaw"), { recursive: true });
    await writeKeysFile(join(elsewhere, "chainsaw", "budgetly.age"), secret, { A: "synced" });
    const result = await store.move(elsewhere, secret);
    expect(result.setAside).toEqual(["budgetly"]);
    expect(await readKeysFile((await store.paths("budgetly")).keys, secret)).toEqual({
      A: "synced",
    });
    expect(await readKeysFile((await store.paths("notes")).keys, secret)).toEqual({ B: "local" });
    // The set-aside copy stays where it was.
    expect(await readKeysFile(join(home, "keys", "budgetly.age"), secret)).toEqual({ A: "local" });
  });

  it("refuses to move files this computer's key can't open, and changes nothing", async () => {
    const store = createKeyStore({ home });
    await writeKeysFile((await store.paths("budgetly")).keys, await generateIdentity(), { A: "x" });
    await expect(store.move(elsewhere, secret)).rejects.toThrow(
      "This computer's key can't open budgetly's keys, so nothing was moved.",
    );
    expect(await store.dir()).toBe(join(home, "keys"));
    expect(await readdir(join(home, "keys"))).toEqual(["budgetly.age"]);
  });

  it("refuses a folder that doesn't exist", async () => {
    const store = createKeyStore({ home });
    await expect(store.move(join(elsewhere, "nope"), secret)).rejects.toThrow(
      "There's no folder at that path on this computer.",
    );
  });

  it("brings in the keys file 0042 left in an app's folder", async () => {
    const store = createKeyStore({ home });
    const root = join(elsewhere, "app");
    await mkdir(join(root, ".chainsaw"), { recursive: true });
    await writeKeysFile(join(root, LEGACY_KEYS_FILE), secret, { A: "old" });
    await writeFile(join(root, ".chainsaw", "keys-check.json"), '{"results":{}}');
    await store.adopt(root, "budgetly");
    expect(await readKeysFile((await store.paths("budgetly")).keys, secret)).toEqual({ A: "old" });
    expect(await readFile((await store.paths("budgetly")).check, "utf8")).toBe('{"results":{}}');
    expect(await readdir(join(root, ".chainsaw"))).toEqual([]);
  });
});

describe("finding synced folders", () => {
  it("finds Dropbox from its info.json, OneDrive from Windows' variables, and the usual names", async () => {
    const dropbox = join(elsewhere, "Dropbox (Personal)");
    const onedrive = join(elsewhere, "OneDrive - Acme");
    await mkdir(dropbox, { recursive: true });
    await mkdir(onedrive, { recursive: true });
    await mkdir(join(home, ".dropbox"), { recursive: true });
    await writeFile(
      join(home, ".dropbox", "info.json"),
      JSON.stringify({ personal: { path: dropbox } }),
    );
    await mkdir(join(home, "Google Drive"), { recursive: true });
    await mkdir(join(home, "iCloudDrive"), { recursive: true });
    const found = await findSyncFolders({
      homeDir: home,
      env: { OneDriveCommercial: onedrive, OneDrive: onedrive },
      platform: "win32",
      driveLetters: [],
    });
    expect(found).toEqual([
      { name: "Dropbox", path: dropbox },
      { name: "OneDrive", path: onedrive },
      { name: "iCloud Drive", path: join(home, "iCloudDrive") },
      { name: "Google Drive", path: join(home, "Google Drive") },
    ]);
  });

  it("finds macOS's CloudStorage folders and iCloud Drive", async () => {
    const cloud = join(home, "Library", "CloudStorage");
    await mkdir(join(cloud, "OneDrive-Personal"), { recursive: true });
    await mkdir(join(cloud, "GoogleDrive-me@example.com", "My Drive"), { recursive: true });
    await mkdir(join(home, "Library", "Mobile Documents", "com~apple~CloudDocs"), {
      recursive: true,
    });
    const found = await findSyncFolders({ homeDir: home, env: {}, platform: "darwin" });
    expect(found.map((f) => f.name)).toEqual(["OneDrive", "iCloud Drive", "Google Drive"]);
    expect(found[2]?.path).toBe(join(cloud, "GoogleDrive-me@example.com", "My Drive"));
  });

  it("finds nothing on a computer without any", async () => {
    expect(await findSyncFolders({ homeDir: home, env: {}, platform: "linux" })).toEqual([]);
  });
});
