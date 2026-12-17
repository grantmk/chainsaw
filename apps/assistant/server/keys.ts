// The Accounts and Keys steps' server side (docs/adr/0039, 0042). A key's value arrives here from the
// page, goes straight into the app's encrypted keys file, and is never logged or sent back.
import {
  accountsFor,
  createKeys,
  defaultStore,
  keyLink,
  keysFor,
  KeysError,
  missingKeys,
  type CredentialStore,
  type FetchLike,
  type KeysCheck,
  type KeysService,
} from "@chainsaw/cli/keys";
import type { AppConfig } from "@chainsaw/config/app";
import {
  type AccountsStatus,
  type CreateLockResponse,
  type MoveStoreResponse,
  type KeyActionResponse,
  type KeysStatus,
} from "../shared/api.ts";
import { readConfig } from "./config-file.ts";
import { readState, updateState } from "./state.ts";

export interface KeysOptions {
  fetch?: FetchLike;
  /** Where this computer's age key is kept (tests pass a memory store). */
  store?: CredentialStore;
  /** Where the key's public facts are kept (tests pass a temporary folder). */
  home?: string;
}

/** A problem the owner can fix, as one plain sentence. */
export class KeyStepError extends Error {}

const passedOf = (check: KeysCheck) =>
  Object.fromEntries(Object.entries(check.results).map(([id, r]) => [id, r.ok]));

export class KeysStep {
  private readonly root: string;
  private readonly options: KeysOptions;
  private service: Promise<KeysService> | null = null;

  constructor(root: string, options: KeysOptions = {}) {
    this.root = root;
    this.options = options;
  }

  /** The keys service itself, for the Provision step's own calls (docs/adr/0047). */
  keysService(): Promise<KeysService> {
    return this.keys();
  }

  /** The keychain is probed once, on first use, not at start-up. */
  private keys(): Promise<KeysService> {
    this.service ??= (async () =>
      createKeys({
        root: this.root,
        store: this.options.store ?? (await defaultStore()),
        ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
        ...(this.options.home ? { home: this.options.home } : {}),
      }))();
    return this.service;
  }

  private async config(): Promise<AppConfig> {
    const config = await readConfig(this.root);
    if (!config.ok) throw new KeyStepError("Save the Details step first.");
    return config.config;
  }

  async accounts(): Promise<AccountsStatus> {
    const config = await readConfig(this.root);
    const keys = await this.keys();
    const [state, check] = await Promise.all([
      readState(this.root),
      config.ok ? keys.readCheck(config.config.slug) : Promise.resolve({ results: {} }),
    ]);
    const passed = passedOf(check);
    const list = config.ok ? accountsFor(config.config) : [];
    return {
      accounts: list.map((a) => ({
        id: a.id,
        name: a.name,
        url: a.url,
        cost: a.cost,
        lead: a.lead,
        why: a.why,
        have: state.accounts.includes(a.id),
        proven: a.keyIds.some((id) => passed[id] === true),
      })),
    };
  }

  async setHave(id: string, have: boolean): Promise<AccountsStatus> {
    await updateState(this.root, (s) => ({
      ...s,
      accounts: have ? [...new Set([...s.accounts, id])] : s.accounts.filter((a) => a !== id),
    }));
    return this.accounts();
  }

  /** Why the Accounts step isn't done: accounts neither ticked nor proven by a key. */
  async accountReasons(): Promise<string[]> {
    const { accounts } = await this.accounts();
    return accounts
      .filter((a) => !a.have && !a.proven)
      .map((a) => `Sign up for ${a.name} (${a.lead.charAt(0).toLowerCase()}${a.lead.slice(1)}).`);
  }

  /** Why the Keys step isn't done. No network: the last check's results. */
  async keyReasons(): Promise<string[]> {
    const config = await readConfig(this.root);
    if (!config.ok) return ["Save the Details step first."];
    const keys = await this.keys();
    const lock = await keys.age.status();
    if (!lock.recipient) return ["Make this computer's key: it locks the app's keys."];
    if (!lock.recoveryConfirmed) return ["Save your recovery key somewhere safe."];
    return missingKeys(config.config, passedOf(await keys.readCheck(config.config.slug))).map(
      (m) => `${m}: no working key yet.`,
    );
  }

  async status(): Promise<KeysStatus> {
    const config = await this.config();
    const keys = await this.keys();
    const lock = await keys.age.status();
    let stored: string[] = [];
    let problem: string | null = null;
    if (lock.recipient) {
      try {
        stored = await keys.stored(config.slug);
      } catch (error) {
        if (!(error instanceof KeysError)) throw error;
        problem = error.message;
      }
    }
    const check = await keys.readCheck(config.slug);
    const saved = new Set(stored);
    return {
      lock: { ...lock, storedIn: await keys.storedIn() },
      store: {
        ...(await keys.location(config.slug)),
        syncFolders: await keys.syncFolders(),
      },
      problem,
      missing: missingKeys(config, passedOf(check)),
      keys: keysFor(config).map((spec) => ({
        id: spec.id,
        service: spec.service,
        link: keyLink(spec, config),
        howTo: spec.howTo,
        copy: spec.copy ?? null,
        group: spec.oneOf?.label ?? null,
        fields: spec.fields.map((f) => ({
          name: f.name,
          label: f.label,
          secret: f.secret,
          multiline: f.multiline === true,
          file: f.file ?? null,
          stored: saved.has(f.name),
        })),
        result: check.results[spec.id] ?? null,
      })),
    };
  }

  private async act(
    work: (keys: KeysService, config: AppConfig) => Promise<{ ok: boolean; detail: string } | null>,
  ): Promise<KeyActionResponse> {
    try {
      const config = await this.config();
      const result = await work(await this.keys(), config);
      return { ok: true, result, keys: await this.status() };
    } catch (error) {
      if (error instanceof KeyStepError || error instanceof KeysError) {
        return { ok: false, error: error.message };
      }
      // cleanValues' messages name a field, never a value.
      if (error instanceof Error && /is required\.$|has no field/.test(error.message)) {
        return { ok: false, error: error.message };
      }
      throw error;
    }
  }

  /** Makes this computer's key and hands back its recovery copy, once. */
  async createLock(): Promise<CreateLockResponse> {
    try {
      const recoveryKey = await (await this.keys()).age.create();
      return { ok: true, recoveryKey, keys: await this.status() };
    } catch (error) {
      if (error instanceof KeysError || error instanceof KeyStepError) {
        return { ok: false, error: error.message };
      }
      throw error;
    }
  }

  /** Moves the key store into a synced folder (null: back to this computer's ~/.chainsaw/keys). */
  async moveStore(target: string | null): Promise<MoveStoreResponse> {
    try {
      const { setAside } = await (await this.keys()).moveStore(target);
      return { ok: true, setAside, keys: await this.status() };
    } catch (error) {
      if (error instanceof KeysError || error instanceof KeyStepError) {
        return { ok: false, error: error.message };
      }
      throw error;
    }
  }

  /** Settles a sync service's conflicted copy of this app's keys file. */
  resolveConflict(name: string, keep: "this" | "other") {
    return this.act(async (keys, config) => {
      await keys.resolveConflict(config.slug, name, keep);
      return null;
    });
  }

  /** Another app on this computer that uses this slug, or null. */
  async slugTaken(slug: string): Promise<string | null> {
    return (await this.keys()).takenBy(slug);
  }

  /** The app's slug changed on the Details step: its keys follow. */
  async renameApp(from: string, to: string): Promise<void> {
    await (await this.keys()).renameApp(from, to);
  }

  /** Shows the recovery key again, only until the owner says it's saved. */
  async revealRecovery(): Promise<CreateLockResponse> {
    const keys = await this.keys();
    const [secret, lock] = await Promise.all([keys.age.secret(), keys.age.status()]);
    if (!secret) return { ok: false, error: "Make this computer's key first." };
    if (lock.recoveryConfirmed) {
      return { ok: false, error: "The recovery key is saved already, so it isn't shown again." };
    }
    return { ok: true, recoveryKey: secret, keys: await this.status() };
  }

  /** The owner has kept the recovery key somewhere safe. */
  confirmRecovery() {
    return this.act(async (keys) => {
      await keys.age.confirmRecovery();
      return null;
    });
  }

  /** Puts a saved recovery key on this computer (a new computer, or one reinstalled). */
  restoreLock(recoveryKey: string) {
    return this.act(async (keys) => {
      await keys.age.restore(recoveryKey);
      return null;
    });
  }
  /** Which keys passed their last check, by key id. No network. */
  async passed(): Promise<Record<string, boolean>> {
    const config = await readConfig(this.root);
    if (!config.ok) return {};
    return passedOf(await (await this.keys()).readCheck(config.config.slug));
  }

  /** One saved key's values, for this server's own calls (docs/adr/0040). Never sent to the page. */
  async readKey(id: string): Promise<Record<string, string> | null> {
    return (await this.keys()).read((await this.config()).slug, id);
  }

  save(id: string, values: Record<string, string>) {
    return this.act(async (keys, config) => {
      if (!keysFor(config).some((k) => k.id === id)) {
        throw new KeyStepError("This app doesn't need that key.");
      }
      if (!(await keys.age.status()).recoveryConfirmed) {
        throw new KeyStepError(
          "Save your recovery key first: without it, losing this computer loses these keys.",
        );
      }
      return keys.save(id, values, config);
    });
  }

  checkAll() {
    return this.act(async (keys, config) => {
      await keys.checkAll(config);
      return null;
    });
  }
}
