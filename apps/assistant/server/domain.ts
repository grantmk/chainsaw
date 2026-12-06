// Domain availability through RDAP, the registries' own free protocol (no key, no account).
// IANA's bootstrap file says which RDAP server answers for each top-level domain.
import { z } from "zod";
import { assistantConfig } from "../assistant.config.ts";
import type { DomainCheck, Registrar } from "../shared/api.ts";

const BOOTSTRAP_URL = "https://data.iana.org/rdap/dns.json";
const bootstrapSchema = z.object({
  services: z.array(z.tuple([z.array(z.string()), z.array(z.string())])),
});

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

export function registrarsFor(domain: string): Registrar[] {
  return assistantConfig.registrars.map((r) => ({
    name: r.name,
    url: r.url.replace("{domain}", encodeURIComponent(domain)),
    affiliate: r.affiliate,
    ...(r.note ? { note: r.note } : {}),
  }));
}

let bootstrap: Promise<z.infer<typeof bootstrapSchema>> | undefined;

async function rdapBase(tld: string, fetcher: Fetch): Promise<string | undefined> {
  bootstrap ??= fetcher(BOOTSTRAP_URL, { signal: AbortSignal.timeout(8000) })
    .then((res) => res.json())
    .then((json: unknown) => bootstrapSchema.parse(json))
    .catch((error: unknown) => {
      bootstrap = undefined; // retry next time
      throw error;
    });
  const { services } = await bootstrap;
  return services.find(([tlds]) => tlds.includes(tld))?.[1][0];
}

export async function checkDomain(input: string, fetcher: Fetch = fetch): Promise<DomainCheck> {
  const domain = input.trim().toLowerCase();
  const registrars = registrarsFor(domain);
  if (!HOSTNAME.test(domain)) {
    return { domain, status: "unknown", detail: "That isn't a valid domain name.", registrars };
  }
  const tld = domain.split(".").at(-1) ?? "";
  try {
    const base = await rdapBase(tld, fetcher);
    if (!base) {
      const detail = `.${tld} has no public RDAP service; check with a registrar.`;
      return { domain, status: "unknown", detail, registrars };
    }
    const url = `${base.replace(/\/?$/, "/")}domain/${domain}`;
    const res = await fetcher(url, { signal: AbortSignal.timeout(8000) });
    if (res.status === 404) return { domain, status: "available", registrars };
    if (res.ok) return { domain, status: "registered", registrars };
    const detail = `The registry answered ${res.status}; try again or check with a registrar.`;
    return { domain, status: "unknown", detail, registrars };
  } catch {
    const detail = "Couldn't reach the registry; check your connection.";
    return { domain, status: "unknown", detail, registrars };
  }
}
