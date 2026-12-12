// The Servers step's server side (docs/adr/0040): reads the chosen provider's catalogue with the
// key saved on the Keys step, suggests a server, and saves the choice to chainsaw.config.ts.
// The key stays in this process; choosing buys nothing (the Provision step does, after approval).
import { createHash } from "node:crypto";
import {
  fetchCatalog,
  PROVIDER_KEYS,
  PROVIDER_NAMES,
  PROVIDERS,
  recommend,
  ServersError,
  SIZE_FLOORS,
  type Provider,
  type ServerCatalog,
  type Zone,
} from "@chainsaw/cli/servers/catalog";
import { InfisicalError, type FetchLike } from "@chainsaw/cli/keys";
import type { AppConfig } from "@chainsaw/config/app";
import { assistantConfig } from "../assistant.config.ts";
import type { SaveServers, ServersActionResponse, ServersStatus } from "../shared/api.ts";
import { readConfig, saveHosting } from "./config-file.ts";
import type { KeysStep } from "./keys.ts";

/** Catalogues change rarely; reading them again on every page load would be slow. */
const CATALOG_TTL_MS = 10 * 60 * 1000;

export function serverHostnames(site: string): { production: string; staging: string } {
  return { production: `server.${site}`, staging: `staging-server.${site}` };
}

/** The `servers` hostnames that go with a hosting choice. */
function hostnamesFor(config: AppConfig, separateStaging: boolean): AppConfig["servers"] {
  const names = serverHostnames(config.domains.site);
  return {
    staging: separateStaging ? names.staging : names.production,
    production: names.production,
  };
}

/** The `servers` hostnames are the ones the saved choice and the current domain give. */
function hostnamesMatch(config: AppConfig): boolean {
  const expected = hostnamesFor(config, config.hosting?.staging !== undefined);
  return (
    config.servers.production === expected.production && config.servers.staging === expected.staging
  );
}

/** Why the step isn't done. No network: only what's in chainsaw.config.ts. */
export async function serversReasons(root: string): Promise<string[]> {
  const config = await readConfig(root);
  if (!config.ok) return ["Save the Details step first."];
  const { hosting } = config.config;
  if (!hosting) return ["Choose where your server runs and how big it is."];
  if (!hostnamesMatch(config.config)) {
    return ["The server names don't match your domain any more: press Save on this step again."];
  }
  return [];
}

export interface ServersOptions {
  fetch?: FetchLike;
  /** This computer's CPU, for the suggestion (tests pass one). */
  arch?: string;
}

export class ServersStep {
  /** By provider and a hash of the key, so a replaced key reads its own account's prices. */
  private readonly cache = new Map<string, { at: number; catalog: ServerCatalog }>();
  private readonly root: string;
  private readonly keys: Pick<KeysStep, "passed" | "readKey">;
  private readonly options: ServersOptions;

  constructor(
    root: string,
    keys: Pick<KeysStep, "passed" | "readKey">,
    options: ServersOptions = {},
  ) {
    this.root = root;
    this.keys = keys;
    this.options = options;
  }

  private async ready(): Promise<Provider[]> {
    const passed = await this.keys.passed();
    return PROVIDERS.filter((p) => passed[PROVIDER_KEYS[p].keyId] === true);
  }

  private async catalog(provider: Provider): Promise<ServerCatalog> {
    const values = await this.keys
      .readKey(PROVIDER_KEYS[provider].keyId)
      .catch((error: unknown) => {
        if (error instanceof InfisicalError) throw new ServersError(error.message);
        throw error;
      });
    const token = values?.[PROVIDER_KEYS[provider].field];
    if (!token) {
      throw new ServersError(`Save a ${PROVIDER_NAMES[provider]} key on the Keys step first.`);
    }
    const key = `${provider}:${createHash("sha256").update(token).digest("hex")}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.catalog;
    const catalog = await fetchCatalog(provider, token, this.options.fetch);
    this.cache.set(key, { at: Date.now(), catalog });
    return catalog;
  }

  async status(wanted?: string): Promise<ServersStatus> {
    const config = await readConfig(this.root);
    if (!config.ok) throw new ServersError("Save the Details step first.");
    const { hosting, domains, posthogRegion } = config.config;
    const ready = await this.ready();
    const provider =
      ready.find((p) => p === wanted) ??
      ready.find((p) => p === hosting?.provider) ??
      ready[0] ??
      null;
    let catalog: ServerCatalog | null = null;
    let problem: string | null = null;
    if (provider) {
      try {
        catalog = await this.catalog(provider);
      } catch (error) {
        if (!(error instanceof ServersError)) throw error;
        problem = error.message;
      }
    } else {
      problem =
        "Save a Hetzner or DigitalOcean key on the Keys step first: the prices come from your account.";
    }
    const zone: Zone = posthogRegion === "eu" ? "europe" : "americas";
    const architecture = (this.options.arch ?? process.arch) === "arm64" ? "arm" : "x86";
    return {
      providers: PROVIDERS.map((p) => {
        const link = assistantConfig.hosts.find((h) => h.provider === p);
        return {
          provider: p,
          name: PROVIDER_NAMES[p],
          url: link?.url ?? "",
          affiliate: link?.affiliate ?? false,
          ready: ready.includes(p),
        };
      }),
      provider,
      catalog,
      problem,
      suggested: catalog
        ? {
            zone,
            architecture,
            shared: recommend(catalog, { zone, architecture, role: "shared" }),
            staging: recommend(catalog, { zone, architecture, role: "staging" }),
          }
        : null,
      floors: { shared: SIZE_FLOORS.shared, staging: SIZE_FLOORS.staging },
      saved: hosting ?? null,
      current: hosting !== undefined && hostnamesMatch(config.config),
      hostnames: serverHostnames(domains.site),
      needsDomain: config.placeholders.some((p) => p.field === "domains"),
    };
  }

  async save(choice: SaveServers): Promise<ServersActionResponse> {
    try {
      const config = await readConfig(this.root);
      if (!config.ok) throw new ServersError("Save the Details step first.");
      const name = PROVIDER_NAMES[choice.provider];
      if (!(await this.ready()).includes(choice.provider)) {
        throw new ServersError(`Save a ${name} key on the Keys step first.`);
      }
      if (config.placeholders.some((p) => p.field === "domains")) {
        throw new ServersError(
          "Save the Details step with your own domain first: the server is named after it.",
        );
      }
      const catalog = await this.catalog(choice.provider);
      const place = catalog.locations.find((l) => l.id === choice.location);
      if (!place) {
        throw new ServersError(`${name} has no servers for sale in ${choice.location} right now.`);
      }
      for (const size of [choice.production, choice.staging]) {
        if (size === null) continue;
        const offer = catalog.offers.find((o) => o.id === size);
        if (offer?.prices[place.id] === undefined) {
          throw new ServersError(
            `${name} doesn't sell ${size} in ${place.name} right now: pick another size or place.`,
          );
        }
      }
      const hosting: NonNullable<AppConfig["hosting"]> = {
        provider: choice.provider,
        location: choice.location,
        production: choice.production,
        ...(choice.staging === null ? {} : { staging: choice.staging }),
      };
      const result = await saveHosting(this.root, {
        hosting,
        servers: hostnamesFor(config.config, choice.staging !== null),
      });
      if (!result.ok) {
        throw new ServersError(
          `chainsaw.config.ts wouldn't take it: ${result.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`,
        );
      }
      return { ok: true, servers: await this.status(choice.provider) };
    } catch (error) {
      if (error instanceof ServersError) return { ok: false, error: error.message };
      throw error;
    }
  }
}
