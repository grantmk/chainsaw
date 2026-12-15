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

/**
 * Where people get the app (GLOSSARY.md "Destination"). The marketing site and admin dashboard
 * are always included, so they aren't listed here.
 */
export const DESTINATIONS = [
  "ios",
  "android",
  "macAppStore",
  "macDirect",
  "microsoftStore",
  "windowsDirect",
  "web",
] as const;
export type Destination = (typeof DESTINATIONS)[number];

/** Destinations that go through an app store review (these cap the app name at 30 characters). */
export const STORE_DESTINATIONS: readonly Destination[] = [
  "ios",
  "android",
  "macAppStore",
  "microsoftStore",
];

/** App Store and Google Play both limit the app name to 30 characters. */
export const STORE_NAME_MAX = 30;
export const DESCRIPTION_MAX = 80;

const providerId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9.-]{0,62}$/, "must be the provider's id, e.g. fsn1 or cx33");

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a #rrggbb colour");
/** The app's two colours: buttons and the splash screen, and the background behind the icon. */
export const brandSchema = z.object({ primary: hexColor, background: hexColor });

export const appConfigSchema = z
  .object({
    /** Human-readable app name shown in stores and UI. */
    name: z.string().trim().min(1, "is required").max(60),
    /** One line about the app: store subtitle starting point, marketing meta description, agent prompts. */
    description: z.string().trim().min(1, "is required").max(DESCRIPTION_MAX),
    /** Where people get the app (docs/adr/0027). Unticking deletes nothing; tooling respects the list. */
    destinations: z
      .array(z.enum(DESTINATIONS))
      .min(1, "pick at least one")
      .refine((list) => new Set(list).size === list.length, "has duplicates"),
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
    brand: brandSchema,
    /** SSH hostnames of the public server(s); staging and production may be the same machine. */
    servers: z.object({ staging: hostname, production: hostname }),
    /**
     * The server(s) chosen on the Assistant's Servers step (docs/adr/0040). Provisioning creates
     * them; nothing is bought by choosing.
     */
    hosting: z
      .object({
        provider: z.enum(["hetzner", "digitalocean"]),
        /** The provider's location or region id, e.g. `fsn1` or `fra1`. */
        location: providerId,
        /** Server type (Hetzner) or size (DigitalOcean) for production. */
        production: providerId,
        /** A separate staging server's size; left out when staging shares production's server. */
        staging: providerId.optional(),
      })
      .optional(),
    /**
     * Store listing IDs, known once each listing exists (provisioning fills them in). Until then the
     * marketing site shows that store as "coming soon". Google Play needs none: its link is the
     * Android package.
     */
    storeIds: z
      .object({
        /** App Store app ID, the digits in apps.apple.com/app/id<digits>. */
        appStore: z.string().regex(/^\d{6,12}$/, "must be the digits of the App Store ID"),
        /** The Mac App Store listing's app ID (its own record in App Store Connect). */
        macAppStore: z.string().regex(/^\d{6,12}$/, "must be the digits of the App Store ID"),
        /** Microsoft Store product ID, e.g. 9NBLGGH4NNS1. */
        microsoftStore: z.string().regex(/^[0-9A-Z]{12}$/, "must be a 12-character product ID"),
      })
      .partial()
      .optional(),
  })
  .superRefine((config, ctx) => {
    const store = config.destinations.some((d) => STORE_DESTINATIONS.includes(d));
    if (store && config.name.length > STORE_NAME_MAX) {
      ctx.addIssue({
        code: "custom",
        path: ["name"],
        message: `must be at most ${STORE_NAME_MAX} characters for the app stores`,
      });
    }
    if (config.hosting) {
      const oneHost = config.servers.staging === config.servers.production;
      const separate = config.hosting.staging !== undefined;
      if (oneHost === separate) {
        ctx.addIssue({
          code: "custom",
          path: ["servers"],
          message: separate
            ? "needs its own staging hostname when hosting has a separate staging server"
            : "must use one hostname for both when staging shares the production server",
        });
      }
    }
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
