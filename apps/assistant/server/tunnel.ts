// What the phone card needs from the rest of the Assistant (docs/adr/0044): the app's name, scheme
// and domain from chainsaw.config.ts, its tunnel set up with the saved Cloudflare key, and the
// cloudflared program (the `cloudflared` package fetches Cloudflare's own release on first use).
import { bin, install } from "cloudflared";
import { ensureDevTunnel, TunnelError } from "@chainsaw/cli/tunnel";
import { readConfig } from "./config-file.ts";
import type { FetchLike } from "@chainsaw/cli/keys";
import type { KeysStep } from "./keys.ts";
import { DEFAULT_PORTS } from "./parts.ts";
import { Runner } from "./run.ts";
import type { AppInfo, PhoneDeps } from "./phone-parts.ts";

export async function appInfo(root: string): Promise<AppInfo> {
  const read = await readConfig(root);
  if (!read.ok) throw new TunnelError("Save the Details step first.");
  const { name, scheme, domains, androidPackage } = read.config;
  const placeholder = read.placeholders.some((p) => p.field === "domains");
  return {
    name,
    scheme,
    domain: placeholder ? null : domains.site,
    androidPackage: `${androidPackage}.dev`,
  };
}

export function devTunnelDeps(
  root: string,
  keys: Pick<KeysStep, "readKey">,
  runner: { restart: (partId: string) => Promise<void>; running: (partId: string) => boolean },
  fetch: FetchLike = globalThis.fetch,
): PhoneDeps {
  return {
    app: () => appInfo(root),
    restart: (id) => runner.restart(id),
    running: (id) => runner.running(id),
    cloudflared: async () => {
      await install(bin, {});
      return { command: bin, args: [] };
    },
    devTunnel: async () => {
      const read = await readConfig(root);
      const app = await appInfo(root);
      if (!read.ok || !app.domain) {
        throw new TunnelError(
          "The tunnel needs your own domain: save it on the Details step, then add it to Cloudflare.",
        );
      }
      const key = await keys.readKey("cloudflare");
      if (!key?.CLOUDFLARE_API_TOKEN || !key.CLOUDFLARE_ACCOUNT_ID) {
        throw new TunnelError("Save your Cloudflare key on the Keys step first.");
      }
      return ensureDevTunnel({
        accountId: key.CLOUDFLARE_ACCOUNT_ID,
        apiToken: key.CLOUDFLARE_API_TOKEN,
        domain: app.domain,
        slug: read.config.slug,
        ports: ports(root),
        fetch,
      });
    },
  };
}

/** This folder's Metro and API ports, as the Run step reads them. */
function ports(root: string): { metro: string; api: string } {
  const env = new Runner(root, [], DEFAULT_PORTS).env();
  return { metro: env.RCT_METRO_PORT ?? "8081", api: env.PORT ?? "3000" };
}
