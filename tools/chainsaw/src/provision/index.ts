// Provisioning (docs/adr/0047): the steps, run with the app's keys file. Shared by the Assistant's
// Provision step and `chainsaw provision`.
import type { AppConfig } from "@chainsaw/config/app";
import type { FetchLike } from "../keys/fake-fetch.ts";
import type { KeysService } from "../keys/service.ts";
import { KeysError } from "../keys/age-key.ts";
import { apply, plan, ProvisionError, type PlanEntry } from "./engine.ts";
import { sshRun, type SshRun } from "./ssh.ts";
import { provisionSteps, type ProvisionContext } from "./steps.ts";

export * from "./engine.ts";
export { provisionSteps, roles, serverName, type ProvisionContext } from "./steps.ts";

export interface ProvisionOptions {
  /** Make changes; without it, only check. */
  apply?: boolean;
  /** Gate ids the owner approved. */
  approved?: readonly string[];
  onProgress?: (text: string) => void;
  fetch?: FetchLike;
  ssh?: SshRun;
  waits?: ProvisionContext["waits"];
}

/** The keys file's own problems (no computer key yet, another app's slug) are the step's to show. */
function asProvisionError(error: unknown): never {
  if (error instanceof KeysError) throw new ProvisionError(error.message);
  throw error;
}

export async function provision(
  keys: Pick<KeysService, "value" | "saveValues" | "log">,
  config: AppConfig,
  options: ProvisionOptions = {},
): Promise<{ plan: PlanEntry[]; changed: string[] }> {
  const ctx: ProvisionContext = {
    config,
    fetch: options.fetch ?? globalThis.fetch,
    secrets: {
      get: (name) => keys.value(config.slug, name).catch(asProvisionError),
      save: (values) => keys.saveValues(config, values).catch(asProvisionError),
    },
    ssh: options.ssh ?? sshRun,
    ...(options.waits ? { waits: options.waits } : {}),
  };
  const steps = provisionSteps(config);
  if (!options.apply) return { plan: await plan(steps, ctx), changed: [] };
  return apply(steps, ctx, {
    ...(options.approved ? { approved: options.approved } : {}),
    ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    audit: (line) => keys.log(config.slug, line),
  });
}
