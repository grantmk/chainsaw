import { z } from "zod";

/**
 * App identity: every name and identifier that differs between apps built from chainsaw.
 * The single source of truth is `chainsaw.config.ts` at the repo root (docs/ARCHITECTURE.md).
 */

const hostname = z
  .string()
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    "must be a lowercase hostname",
  );

const reverseDns = z
  .string()
  .regex(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9_]*){2,}$/, "must look like com.example.myapp");

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a #rrggbb colour");

export const appConfigSchema = z.object({
  /** Human-readable app name shown in stores and UI. */
  name: z.string().min(1),
  /** kebab-case identifier used for resource names (buckets, databases, Kamal service). */
  slug: z.string().regex(/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/, "must be kebab-case, 3-40 chars"),
  /** Deep-link scheme, e.g. `myapp` for myapp:// */
  scheme: z.string().regex(/^[a-z][a-z0-9+.-]*$/, "must be a lowercase URL scheme"),
  /** iOS + macOS bundle identifier. */
  bundleId: reverseDns,
  /** Android application id. */
  androidPackage: reverseDns,
  /** Microsoft Store package identity name, e.g. `Example.MyApp`. */
  windowsIdentity: z.string().regex(/^[A-Za-z0-9.-]{3,50}$/),
  domains: z.object({
    site: hostname,
    app: hostname,
    api: hostname,
    admin: hostname,
    downloads: hostname,
    media: hostname,
    updates: hostname,
  }),
  /** From header for transactional email, e.g. `My App <hello@example.com>`. */
  emailFrom: z.string().regex(/^.+ <[^@\s]+@[^@\s]+>$/, 'must look like "Name <email@domain>"'),
  /** PostHog cloud region, chosen when the app is set up (affects GDPR and the privacy policy). */
  posthogRegion: z.enum(["us", "eu"]),
  brand: z.object({ primary: hexColor, background: hexColor }),
  /** SSH hostnames of the public server(s); staging and production may be the same machine. */
  servers: z.object({ staging: hostname, production: hostname }),
});

export type AppConfig = z.infer<typeof appConfigSchema>;

/** Validates and returns the app config; throws a readable error listing every problem. */
export function defineConfig(config: AppConfig): AppConfig {
  const result = appConfigSchema.safeParse(config);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`chainsaw.config.ts is invalid:\n${problems}`);
  }
  return result.data;
}

/** PostHog ingestion host for the app's region, unless POSTHOG_HOST overrides it. */
export function posthogHostFor(region: AppConfig["posthogRegion"]): string {
  return region === "eu" ? "https://eu.i.posthog.com" : "https://us.i.posthog.com";
}
