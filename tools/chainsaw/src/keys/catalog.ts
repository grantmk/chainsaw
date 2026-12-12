// What the owner signs up for and which bootstrap keys provisioning needs (docs/PROVISIONING.md,
// docs/PUBLISHING.md, docs/adr/0039). Browser-safe: the Assistant's page imports the labels.
import type { AppConfig, Destination } from "@chainsaw/config/app";

const APPLE: Destination[] = ["ios", "macAppStore", "macDirect"];

export interface Account {
  id: string;
  name: string;
  url: string;
  cost: string;
  /** How long sign-up takes before you can use it. */
  lead: string;
  why: string;
  needs: Destination[] | "all";
  /** Passing any of these keys proves the account exists ("infisical": the Keys step's connection). */
  keyIds: string[];
}

export const ACCOUNTS: Account[] = [
  {
    id: "duns",
    name: "D-U-N-S number",
    url: "https://developer.apple.com/enroll/duns-lookup/",
    cost: "Free",
    lead: "Up to 30 days: start first",
    why: "Apple and Google need it for an organisation account, so the store shows your company's name.",
    needs: [...APPLE, "android"],
    keyIds: [],
  },
  {
    id: "apple",
    name: "Apple Developer Program",
    url: "https://developer.apple.com/programs/enroll/",
    cost: "$99 a year",
    lead: "1–2 days once you have the D-U-N-S number",
    why: "The App Store, the Mac App Store and signed Mac downloads.",
    needs: APPLE,
    keyIds: ["apple"],
  },
  {
    id: "google-play",
    name: "Google Play Console",
    url: "https://play.google.com/console/signup",
    cost: "$25 once",
    lead: "A few days for the identity check",
    why: "Google Play. Choose an organisation account: personal ones must run a 14-day test with 12 testers first.",
    needs: ["android"],
    keyIds: ["google-play"],
  },
  {
    id: "microsoft",
    name: "Microsoft Partner Center",
    url: "https://storedeveloper.microsoft.com/",
    cost: "Free (check when you sign up)",
    lead: "A few days for the account check",
    why: "The Microsoft Store.",
    needs: ["microsoftStore"],
    keyIds: ["microsoft"],
  },
  {
    id: "windows-signing",
    name: "Windows code signing (Azure Artifact Signing)",
    url: "https://azure.microsoft.com/products/artifact-signing",
    cost: "About $10 a month",
    lead: "Days for identity validation",
    why: "Signs the Windows installers so Windows trusts them. Organisations anywhere, or individuals in the USA or Canada; otherwise buy an OV certificate.",
    needs: ["microsoftStore", "windowsDirect"],
    keyIds: [],
  },
  {
    id: "cloudflare",
    name: "Cloudflare",
    url: "https://dash.cloudflare.com/sign-up",
    cost: "Free, then R2 storage by the GB",
    lead: "Minutes",
    why: "DNS for your domain, downloads, update feeds and backups.",
    needs: "all",
    keyIds: ["cloudflare"],
  },
  {
    id: "aws",
    name: "Amazon Web Services",
    url: "https://portal.aws.amazon.com/billing/signup",
    cost: "Pennies: email sending only",
    lead: "Minutes, then days for email production access",
    why: "Sends your app's emails (Amazon SES).",
    needs: "all",
    keyIds: ["aws"],
  },
  {
    id: "server",
    name: "Server provider (Hetzner or DigitalOcean)",
    url: "https://accounts.hetzner.com/signUp",
    cost: "About $10–40 a month",
    lead: "Minutes to a day",
    why: "Runs staging and production.",
    needs: "all",
    keyIds: ["hetzner", "digitalocean"],
  },
  {
    id: "github",
    name: "GitHub",
    url: "https://github.com/signup",
    cost: "Free",
    lead: "Minutes",
    why: "Holds your app's code.",
    needs: "all",
    keyIds: ["github"],
  },
  {
    id: "posthog",
    name: "PostHog",
    url: "https://app.posthog.com/signup",
    cost: "Free to start",
    lead: "Minutes",
    why: "Analytics and error tracking.",
    needs: "all",
    keyIds: ["posthog"],
  },
  {
    id: "infisical",
    name: "Infisical",
    url: "https://app.infisical.com/signup",
    cost: "Free for one person",
    lead: "Minutes",
    why: "Keeps your keys safe. The Keys step saves them there.",
    needs: "all",
    keyIds: ["infisical"],
  },
];

export interface KeyField {
  /** The name it's stored under in Infisical. */
  name: string;
  label: string;
  /** Hidden as it's typed. */
  secret: boolean;
  /** Kept line by line (a key file); otherwise trimmed. */
  multiline?: boolean;
  /** Offer a file picker for this extension. */
  file?: string;
}

export interface KeySpec {
  id: string;
  service: string;
  fields: KeyField[];
  /** Where to make it. `{posthog}` becomes the app's PostHog host. */
  link: string;
  howTo: string[];
  /** Text to copy into the service while making the key (a policy). */
  copy?: { label: string; text: string };
  needs: Destination[] | "all";
  /** Keys in the same group stand in for each other: one passing is enough. */
  oneOf?: { group: string; label: string };
  /**
   * `app`: kept in the app's own Infisical project because it only works for this app (GitHub's
   * token is limited to one repository). Otherwise it covers the owner's whole account and is kept
   * once in the shared project every app on this computer reads (docs/adr/0041).
   */
  scope?: "app";
}

const AWS_POLICY = JSON.stringify(
  {
    Version: "2012-10-17",
    Statement: [
      { Effect: "Allow", Action: ["ses:*", "sns:*"], Resource: "*" },
      {
        Effect: "Allow",
        Action: [
          "iam:CreateUser",
          "iam:GetUser",
          "iam:TagUser",
          "iam:PutUserPolicy",
          "iam:GetUserPolicy",
          "iam:CreateAccessKey",
          "iam:ListAccessKeys",
          "iam:DeleteAccessKey",
        ],
        Resource: "arn:aws:iam::*:user/chainsaw/*",
      },
    ],
  },
  null,
  2,
);

const SERVER = { group: "server", label: "Server provider" };

export const KEYS: KeySpec[] = [
  {
    id: "cloudflare",
    service: "Cloudflare",
    fields: [
      { name: "CLOUDFLARE_ACCOUNT_ID", label: "Account ID", secret: false },
      { name: "CLOUDFLARE_API_TOKEN", label: "API token", secret: true },
    ],
    link: "https://dash.cloudflare.com/?to=/:account/api-tokens",
    howTo: [
      "Press Create Token, then Create Custom Token.",
      "Add these permissions: Account · Account API Tokens · Edit; Account · Workers R2 Storage · Edit; Account · Access: Apps and Policies · Edit; Zone · Zone · Edit; Zone · DNS · Edit (all zones).",
      "Create it and copy the token. The Account ID is on the account's home page, on the right.",
    ],
    needs: "all",
  },
  {
    id: "aws",
    service: "Amazon Web Services",
    fields: [
      { name: "AWS_ACCESS_KEY_ID", label: "Access key ID", secret: false },
      { name: "AWS_SECRET_ACCESS_KEY", label: "Secret access key", secret: true },
    ],
    link: "https://console.aws.amazon.com/iam/home#/users/create",
    howTo: [
      "Make a user named chainsaw-bootstrap, without console access.",
      "Choose Attach policies directly, make none, and create the user. Then open it, choose Add permissions → Create inline policy → JSON, paste the policy below and save it.",
      "Open Security credentials → Create access key → Application running outside AWS, and copy both values. Never use your root account's keys.",
    ],
    copy: { label: "Copy the policy", text: AWS_POLICY },
    needs: "all",
  },
  {
    id: "hetzner",
    service: "Hetzner Cloud",
    fields: [{ name: "HCLOUD_TOKEN", label: "API token", secret: true }],
    link: "https://console.hetzner.cloud/projects",
    howTo: [
      "Make a project named chainsaw (all your apps' servers go in it, labelled by app) and open it.",
      "Open Security → API tokens → Generate API token, choose Read & Write, and copy it.",
    ],
    needs: "all",
    oneOf: SERVER,
  },
  {
    id: "digitalocean",
    service: "DigitalOcean",
    fields: [{ name: "DIGITALOCEAN_TOKEN", label: "Personal access token", secret: true }],
    link: "https://cloud.digitalocean.com/account/api/tokens/new",
    howTo: ["Name it chainsaw, choose Full Access, generate it and copy it."],
    needs: "all",
    oneOf: SERVER,
  },
  {
    id: "github",
    service: "GitHub",
    fields: [{ name: "GITHUB_TOKEN", label: "Fine-grained token", secret: true }],
    link: "https://github.com/settings/personal-access-tokens/new",
    howTo: [
      "Resource owner: whoever owns the app's repository. Repository access: Only select repositories, and pick the app's repository.",
      "Repository permissions, all Read and write: Administration, Contents, Secrets, Variables, Environments.",
      "Generate it and copy it.",
    ],
    needs: "all",
    scope: "app",
  },
  {
    id: "apple",
    service: "App Store Connect",
    fields: [
      { name: "ASC_KEY_ID", label: "Key ID", secret: false },
      { name: "ASC_ISSUER_ID", label: "Issuer ID", secret: false },
      {
        name: "ASC_PRIVATE_KEY",
        label: "Key file (.p8)",
        secret: true,
        multiline: true,
        file: ".p8",
      },
    ],
    link: "https://appstoreconnect.apple.com/access/integrations/api",
    howTo: [
      "Under Team Keys, press +, name it chainsaw, and choose Access: Admin.",
      "Download the key file: Apple lets you download it only once. Copy the Key ID from the row and the Issuer ID from above the table.",
    ],
    needs: APPLE,
  },
  {
    id: "google-play",
    service: "Google Play",
    fields: [
      {
        name: "GOOGLE_PLAY_SERVICE_ACCOUNT",
        label: "Service account key (.json)",
        secret: true,
        multiline: true,
        file: ".json",
      },
    ],
    link: "https://console.cloud.google.com/iam-admin/serviceaccounts/create",
    howTo: [
      "Make a service account named chainsaw-play, with no roles. Open it → Keys → Add key → JSON: a key file downloads.",
      "In Play Console, open Users and permissions → Invite new users, paste the service account's email and give it Admin under Account permissions.",
    ],
    needs: ["android"],
  },
  {
    id: "microsoft",
    service: "Microsoft Partner Center",
    fields: [
      { name: "MS_TENANT_ID", label: "Tenant ID", secret: false },
      { name: "MS_CLIENT_ID", label: "Client ID", secret: false },
      { name: "MS_CLIENT_SECRET", label: "Key (client secret)", secret: true },
    ],
    link: "https://partner.microsoft.com/dashboard/account/v3/usermanagement",
    howTo: [
      "Open Microsoft Entra applications → Create Microsoft Entra application, and give it the Manager role.",
      "Open it and press Add new key. Copy the Tenant ID, the Client ID and the key: the key is shown only once.",
    ],
    needs: ["microsoftStore"],
  },
  {
    id: "posthog",
    service: "PostHog",
    fields: [{ name: "POSTHOG_PERSONAL_API_KEY", label: "Personal API key", secret: true }],
    link: "{posthog}/settings/user-api-keys",
    howTo: [
      "Press Create personal API key, name it chainsaw, choose All access for your organisation, and copy it.",
    ],
    needs: "all",
  },
];

const wanted = (needs: Destination[] | "all", config: Pick<AppConfig, "destinations">) =>
  needs === "all" || needs.some((d) => config.destinations.includes(d));

export const accountsFor = (config: Pick<AppConfig, "destinations">) =>
  ACCOUNTS.filter((a) => wanted(a.needs, config));

export const keysFor = (config: Pick<AppConfig, "destinations">) =>
  KEYS.filter((k) => wanted(k.needs, config));

export const keySpec = (id: string) => KEYS.find((k) => k.id === id);

export const posthogApp = (region: AppConfig["posthogRegion"]) =>
  region === "eu" ? "https://eu.posthog.com" : "https://us.posthog.com";

export const keyLink = (spec: KeySpec, config: Pick<AppConfig, "posthogRegion">) =>
  spec.link.replace("{posthog}", posthogApp(config.posthogRegion));

/** Which needed keys (by service, or group label) haven't passed their check. */
export function missingKeys(
  config: Pick<AppConfig, "destinations">,
  passed: Readonly<Record<string, boolean>>,
): string[] {
  const missing: string[] = [];
  const groups = new Map<string, boolean>();
  for (const spec of keysFor(config)) {
    const ok = passed[spec.id] === true;
    if (!spec.oneOf) {
      if (!ok) missing.push(spec.service);
      continue;
    }
    if (!groups.has(spec.oneOf.label)) missing.push(spec.oneOf.label);
    groups.set(spec.oneOf.label, (groups.get(spec.oneOf.label) ?? false) || ok);
  }
  return missing.filter((m) => groups.get(m) !== true);
}

/** Exactly the key's fields, trimmed; key files keep their lines with Windows line ends removed. */
export function cleanValues(
  spec: KeySpec,
  values: Readonly<Record<string, string>>,
): Record<string, string> {
  const known = new Set(spec.fields.map((f) => f.name));
  const unknown = Object.keys(values).filter((name) => !known.has(name));
  if (unknown.length > 0) throw new Error(`${spec.service} has no field ${unknown.join(", ")}.`);
  const out: Record<string, string> = {};
  for (const field of spec.fields) {
    const raw = values[field.name] ?? "";
    const value = field.multiline ? raw.replace(/\r\n?/g, "\n").trim() + "\n" : raw.trim();
    if (value.trim() === "") throw new Error(`${field.label} is required.`);
    out[field.name] = value;
  }
  return out;
}
