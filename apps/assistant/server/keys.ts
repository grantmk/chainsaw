// The Accounts and Keys steps' server side (docs/adr/0039). A key's value arrives here from the
// page, goes straight to Infisical, and is never written to disk, logged or sent back.
import {
  accountsFor,
  createKeys,
  defaultStore,
  InfisicalError,
  keyLink,
  keysFor,
  KeysError,
  missingKeys,
  NotConnectedError,
  type CredentialStore,
  type FetchLike,
  type InfisicalIdentity,
  type KeysCheck,
  type KeysService,
} from "@chainsaw/cli/keys";
import type { AppConfig } from "@chainsaw/config/app";
import { type AccountsStatus, type KeyActionResponse, type KeysStatus } from "../shared/api.ts";
import { readConfig } from "./config-file.ts";
import { readState, updateState } from "./state.ts";

export interface KeysOptions {
  fetch?: FetchLike;
  /** Where the Infisical identity is kept (tests pass a memory store). */
  store?: CredentialStore;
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

  /** The keychain is probed once, on first use, not at start-up. */
  private keys(): Promise<KeysService> {
    this.service ??= (async () =>
      createKeys({
        root: this.root,
        store: this.options.store ?? (await defaultStore()),
        ...(this.options.fetch ? { fetch: this.options.fetch } : {}),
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
    const [state, check, connection] = await Promise.all([
      readState(this.root),
      keys.readCheck(),
      keys.connection(),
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
        proven: a.keyIds.some((id) =>
          id === "infisical" ? connection !== null : passed[id] === true,
        ),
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
    if (!(await keys.connection())) return ["Connect Infisical, where the keys are kept."];
    return missingKeys(config.config, passedOf(await keys.readCheck())).map(
      (m) => `${m}: no working key yet.`,
    );
  }

  async status(): Promise<KeysStatus> {
    const config = await this.config();
    const keys = await this.keys();
    const connection = await keys.connection();
    let stored: string[] = [];
    let problem: string | null = null;
    if (connection) {
      try {
        stored = await keys.stored();
      } catch (error) {
        problem = error instanceof InfisicalError ? error.message : "Couldn't read Infisical.";
      }
    }
    const check = await keys.readCheck();
    const saved = new Set(stored);
    return {
      connection,
      savedSignIn: await keys.savedSignIn(),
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
      if (
        error instanceof KeyStepError ||
        error instanceof KeysError ||
        error instanceof InfisicalError ||
        error instanceof NotConnectedError
      ) {
        return { ok: false, error: error.message };
      }
      // cleanValues' messages name a field, never a value.
      if (error instanceof Error && /is required\.$|has no field/.test(error.message)) {
        return { ok: false, error: error.message };
      }
      throw error;
    }
  }

  /**
   * Connects this app: with a pasted identity, or `null` for the sign-in already on this computer.
   * Then checks every saved key, so shared keys show as working here at once (docs/adr/0041).
   */
  connect(identity: InfisicalIdentity | null) {
    return this.act(async (keys, config) => {
      await keys.connect(identity, config);
      // Connected either way: a check that can't read Infisical shows as the status's problem.
      await keys.checkAll(config).catch((error: unknown) => {
        if (!(error instanceof InfisicalError)) throw error;
      });
      return null;
    });
  }

  /** Which keys passed their last check, by key id. No network. */
  async passed(): Promise<Record<string, boolean>> {
    return passedOf(await (await this.keys()).readCheck());
  }

  /** One saved key's values, for this server's own calls (docs/adr/0040). Never sent to the page. */
  async readKey(id: string): Promise<Record<string, string> | null> {
    return (await this.keys()).read(id);
  }

  async forget(): Promise<void> {
    await (await this.keys()).forget();
  }

  save(id: string, values: Record<string, string>) {
    return this.act(async (keys, config) => {
      if (!keysFor(config).some((k) => k.id === id)) {
        throw new KeyStepError("This app doesn't need that key.");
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
