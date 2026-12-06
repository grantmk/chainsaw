import type { AppConfig } from "./app-config.ts";

/**
 * The few answers a person gives on the Assistant's Details step. Everything else in the app
 * identity is derived from them (and can be overridden): docs/adr/0027.
 */
export interface IdentityInputs {
  name: string;
  /** Reverse-DNS organisation identifier, e.g. `com.acme`. */
  org: string;
  /** Primary domain, e.g. `acme.app`. */
  domain: string;
}

export type DerivedIdentity = Pick<
  AppConfig,
  "slug" | "scheme" | "bundleId" | "androidPackage" | "windowsIdentity" | "domains" | "emailFrom"
>;

function words(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function pascal(text: string): string {
  return words(text)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join("");
}

/** kebab-case slug: starts with a letter, 3–40 characters. */
export function slugFor(name: string): string {
  let slug = words(name)
    .join("-")
    .replace(/^[^a-z]+/, "");
  if (slug === "") slug = "app";
  else if (slug.length < 3) slug = `${slug}-app`;
  return slug.slice(0, 40).replace(/-+$/, "");
}

export function deriveIdentity(inputs: IdentityInputs): DerivedIdentity {
  const slug = slugFor(inputs.name);
  const compact = slug.replace(/-/g, "");
  const org = inputs.org.trim().toLowerCase();
  const domain = inputs.domain.trim().toLowerCase();
  const orgName = org.split(".").at(-1) ?? org;
  const sub = (prefix: string) => `${prefix}.${domain}`;
  return {
    slug,
    scheme: compact,
    bundleId: `${org}.${compact}`,
    androidPackage: `${org}.${compact}`,
    windowsIdentity: `${pascal(orgName) || "Example"}.${pascal(inputs.name) || "App"}`.slice(0, 50),
    domains: {
      site: domain,
      app: sub("app"),
      api: sub("api"),
      admin: sub("admin"),
      downloads: sub("downloads"),
      media: sub("media"),
      updates: sub("updates"),
    },
    emailFrom: `${inputs.name.trim()} <hello@${domain}>`,
  };
}

/** The Details step's inputs as they'd be read back from a saved config. */
export function identityInputsOf(config: AppConfig): IdentityInputs {
  return {
    name: config.name,
    org: config.bundleId.split(".").slice(0, -1).join("."),
    domain: config.domains.site,
  };
}

const EXAMPLE_HOST = /(^|\.)example\.(com|org|net)$/;
export const PLACEHOLDER_DESCRIPTION = "One line about what the app does.";

export interface Placeholder {
  /** Top-level `chainsaw.config.ts` key still holding a template value. */
  field: keyof AppConfig;
  message: string;
}

/** Values from the chainsaw template that must be replaced before an app ships anywhere. */
export function placeholders(config: AppConfig): Placeholder[] {
  const found: Placeholder[] = [];
  const domains = Object.entries(config.domains).filter(([, host]) => EXAMPLE_HOST.test(host));
  if (domains.length > 0) {
    const keys = domains.map(([k]) => k).join(", ");
    found.push({ field: "domains", message: `domains still use example.com: ${keys}` });
  }
  if (Object.values(config.servers).some((h) => EXAMPLE_HOST.test(h))) {
    found.push({ field: "servers", message: "servers still point at example.com" });
  }
  for (const key of ["bundleId", "androidPackage"] as const) {
    if (config[key].startsWith("com.example.")) {
      found.push({ field: key, message: `${key} is still ${config[key]}` });
    }
  }
  if (config.name === "My App") found.push({ field: "name", message: 'name is still "My App"' });
  if (config.description === PLACEHOLDER_DESCRIPTION) {
    found.push({ field: "description", message: "description is still the template's" });
  }
  if (/example\.com>$/.test(config.emailFrom)) {
    found.push({ field: "emailFrom", message: "emailFrom still uses example.com" });
  }
  return found;
}

/** placeholders() as messages for the CLI (`chainsaw doctor`, `chainsaw ship`). */
export function placeholderProblems(config: AppConfig): string[] {
  return placeholders(config).map((p) => `chainsaw.config.ts: ${p.message}`);
}
