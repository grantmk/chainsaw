// One read-only call per bootstrap key, proving it works (docs/adr/0039). Endpoints checked
// 2026-12-12 against each service's own API docs. Results never contain a key's value.
import { Hash } from "@smithy/hash-node";
import { SignatureV4 } from "@smithy/signature-v4";
import { importPKCS8, SignJWT } from "jose";
import { z } from "zod";
import type { AppConfig } from "@chainsaw/config/app";
import { posthogApp } from "./catalog.ts";
import type { FetchLike } from "./fake-fetch.ts";

export interface VerifyContext {
  fetch: FetchLike;
  config: Pick<AppConfig, "posthogRegion">;
  /** The app's own GitHub repository, once `origin` points at it. */
  repo: { owner: string; name: string } | null;
}

export interface KeyResult {
  ok: boolean;
  /** What was proven (an account, a user) or, when not ok, what to do, in plain words. */
  detail: string;
}

type Values = Readonly<Record<string, string>>;

class Unreachable extends Error {}

const pass = (detail: string): KeyResult => ({ ok: true, detail });
const failed = (detail: string): KeyResult => ({ ok: false, detail });

async function call(
  ctx: VerifyContext,
  service: string,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  try {
    return await ctx.fetch(url, init);
  } catch {
    throw new Unreachable(`Couldn't reach ${service}. Check your internet connection.`);
  }
}

const bearer = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: "application/json",
});
const status = (r: Response) => `(it answered ${String(r.status)})`;

async function cloudflare(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  const token = v.CLOUDFLARE_API_TOKEN ?? "";
  const account = encodeURIComponent(v.CLOUDFLARE_ACCOUNT_ID ?? "");
  const path = token.startsWith("cfat_")
    ? `accounts/${account}/tokens/verify`
    : "user/tokens/verify";
  const r = await call(ctx, "Cloudflare", `https://api.cloudflare.com/client/v4/${path}`, {
    headers: bearer(token),
  });
  const body = z
    .object({ success: z.boolean(), result: z.object({ status: z.string() }).optional() })
    .safeParse(await r.json().catch(() => null));
  if (r.ok && body.success && body.data.result?.status === "active") {
    return pass("The token is active.");
  }
  if (body.success && body.data.result && body.data.result.status !== "active") {
    return failed(`The token is ${body.data.result.status}: make a new one.`);
  }
  return failed(
    "Cloudflare doesn't accept this token. Check you copied all of it, and that the Account ID is the account that owns it.",
  );
}

async function aws(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  const body = "Action=GetCallerIdentity&Version=2011-06-15";
  const signer = new SignatureV4({
    credentials: {
      accessKeyId: v.AWS_ACCESS_KEY_ID ?? "",
      secretAccessKey: v.AWS_SECRET_ACCESS_KEY ?? "",
    },
    region: "us-east-1",
    service: "sts",
    sha256: Hash.bind(null, "sha256"),
  });
  const signed = await signer.sign({
    method: "POST",
    protocol: "https:",
    hostname: "sts.amazonaws.com",
    path: "/",
    headers: {
      host: "sts.amazonaws.com",
      "content-type": "application/x-www-form-urlencoded; charset=utf-8",
    },
    body,
  });
  const r = await call(ctx, "AWS", "https://sts.amazonaws.com/", {
    method: "POST",
    headers: signed.headers,
    body,
  });
  const text = await r.text();
  if (!r.ok) {
    return failed(
      "AWS doesn't accept this access key. Check both values, and that the key is active in IAM.",
    );
  }
  const arn = /<Arn>([^<]+)<\/Arn>/.exec(text)?.[1] ?? "";
  if (arn.endsWith(":root")) {
    return failed(
      "This is your AWS root account's key. Delete it in IAM and make the chainsaw-bootstrap user's key instead.",
    );
  }
  return pass(`Signed in as ${arn}.`);
}

async function simpleBearer(
  ctx: VerifyContext,
  name: string,
  url: string,
  token: string,
): Promise<KeyResult> {
  const r = await call(ctx, name, url, { headers: bearer(token) });
  if (r.ok) return pass("The token works.");
  if (r.status === 401) return failed(`${name} doesn't accept this token: make a new one.`);
  if (r.status === 403)
    return failed(`${name} accepts the token but it can't read: give it write access.`);
  return failed(`${name} couldn't check the token ${status(r)}.`);
}

async function github(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  const token = v.GITHUB_TOKEN ?? "";
  const headers = { ...bearer(token), "x-github-api-version": "2022-11-28" };
  if (!ctx.repo) {
    const r = await call(ctx, "GitHub", "https://api.github.com/user", { headers });
    if (!r.ok) return failed("GitHub doesn't accept this token: make a new one.");
    return pass(
      "The token works. It's checked against the app's repository once the GitHub step is done.",
    );
  }
  const { owner, name } = ctx.repo;
  const r = await call(ctx, "GitHub", `https://api.github.com/repos/${owner}/${name}`, { headers });
  if (r.status === 401) return failed("GitHub doesn't accept this token: make a new one.");
  if (!r.ok) {
    return failed(
      `The token can't see ${owner}/${name}. Edit it on GitHub: Repository access must include ${name}.`,
    );
  }
  const repo = z
    .object({ permissions: z.object({ admin: z.boolean() }).partial().optional() })
    .safeParse(await r.json().catch(() => null));
  if (repo.success && repo.data.permissions?.admin === true) {
    return pass(`It can manage ${owner}/${name}.`);
  }
  return failed(
    `The token can see ${owner}/${name} but not manage it. Edit it on GitHub and set Administration to Read and write.`,
  );
}

async function apple(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  let key;
  try {
    key = await importPKCS8(v.ASC_PRIVATE_KEY ?? "", "ES256");
  } catch {
    return failed(
      "That isn't the key file Apple gave you. Choose the AuthKey_….p8 file you downloaded.",
    );
  }
  const now = Math.floor(Date.now() / 1000);
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: v.ASC_KEY_ID ?? "", typ: "JWT" })
    .setIssuer(v.ASC_ISSUER_ID ?? "")
    .setAudience("appstoreconnect-v1")
    .setIssuedAt(now)
    .setExpirationTime(now + 10 * 60)
    .sign(key);
  const r = await call(
    ctx,
    "App Store Connect",
    "https://api.appstoreconnect.apple.com/v1/apps?limit=1",
    {
      headers: bearer(jwt),
    },
  );
  if (r.ok) return pass("App Store Connect accepts the key.");
  if (r.status === 401) {
    return failed(
      "Apple doesn't accept this key. Check the Key ID and Issuer ID match the key file, and that the key isn't revoked.",
    );
  }
  if (r.status === 403)
    return failed("The key works but can't read apps: make one with Admin access.");
  return failed(`App Store Connect couldn't check the key ${status(r)}.`);
}

const serviceAccountSchema = z.object({
  type: z.literal("service_account"),
  client_email: z.string(),
  private_key: z.string(),
});

async function googlePlay(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(v.GOOGLE_PLAY_SERVICE_ACCOUNT ?? "");
  } catch {
    parsed = null;
  }
  const account = serviceAccountSchema.safeParse(parsed);
  if (!account.success) {
    return failed(
      "That isn't a service account key. In Google Cloud, open the service account → Keys → Add key → JSON, and choose the file it downloads.",
    );
  }
  let key;
  try {
    key = await importPKCS8(account.data.private_key, "RS256");
  } catch {
    return failed("The key file is damaged: download a new JSON key for the service account.");
  }
  const now = Math.floor(Date.now() / 1000);
  const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/androidpublisher" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(account.data.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt(now)
    .setExpirationTime(now + 600)
    .sign(key);
  const r = await call(ctx, "Google", "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (r.ok) {
    return pass(
      `Google accepts the key for ${account.data.client_email}. Play access is checked when the app's listing exists.`,
    );
  }
  return failed(
    "Google doesn't accept this key: it may have been deleted or disabled. Make a new JSON key for the service account.",
  );
}

async function microsoft(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  const tenant = encodeURIComponent(v.MS_TENANT_ID ?? "");
  const token = await call(
    ctx,
    "Microsoft",
    `https://login.microsoftonline.com/${tenant}/oauth2/token`,
    {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: v.MS_CLIENT_ID ?? "",
        client_secret: v.MS_CLIENT_SECRET ?? "",
        resource: "https://manage.devcenter.microsoft.com",
      }).toString(),
    },
  );
  const access = z
    .object({ access_token: z.string() })
    .safeParse(await token.json().catch(() => null));
  if (!token.ok || !access.success) {
    return failed(
      "Microsoft doesn't accept these values. Check the Tenant ID, Client ID and key, and that the key hasn't expired.",
    );
  }
  const r = await call(
    ctx,
    "Partner Center",
    "https://manage.devcenter.microsoft.com/v1.0/my/applications?top=1",
    { headers: bearer(access.data.access_token) },
  );
  // 404 is Partner Center's answer for "no apps yet": the key still works.
  if (r.ok || r.status === 404) return pass("Partner Center accepts the key.");
  return failed(
    "The key signs in, but Partner Center doesn't let it in. In Partner Center, add the Microsoft Entra application under User management with the Manager role.",
  );
}

async function posthog(v: Values, ctx: VerifyContext): Promise<KeyResult> {
  const host = posthogApp(ctx.config.posthogRegion);
  const r = await call(ctx, "PostHog", `${host}/api/users/@me/`, {
    headers: bearer(v.POSTHOG_PERSONAL_API_KEY ?? ""),
  });
  if (r.ok) {
    const me = z.object({ email: z.string() }).safeParse(await r.json().catch(() => null));
    return pass(me.success ? `Signed in as ${me.data.email}.` : "The key works.");
  }
  if (r.status === 401) {
    return failed(
      `PostHog doesn't accept this key at ${host}. Check it's a personal API key from the same region as the app.`,
    );
  }
  if (r.status === 403)
    return failed("The key works but can't read your user: give it All access.");
  return failed(`PostHog couldn't check the key ${status(r)}.`);
}

const VERIFIERS: Record<string, (v: Values, ctx: VerifyContext) => Promise<KeyResult>> = {
  cloudflare,
  aws,
  hetzner: (v, ctx) =>
    simpleBearer(ctx, "Hetzner", "https://api.hetzner.cloud/v1/locations", v.HCLOUD_TOKEN ?? ""),
  digitalocean: (v, ctx) =>
    simpleBearer(
      ctx,
      "DigitalOcean",
      "https://api.digitalocean.com/v2/account",
      v.DIGITALOCEAN_TOKEN ?? "",
    ),
  github,
  apple,
  "google-play": googlePlay,
  microsoft,
  posthog,
};

export async function verifyKey(
  id: string,
  values: Values,
  ctx: VerifyContext,
): Promise<KeyResult> {
  const verify = VERIFIERS[id];
  if (!verify) return failed(`There's no check for ${id}.`);
  try {
    return await verify(values, ctx);
  } catch (error) {
    if (error instanceof Unreachable) return failed(error.message);
    return failed("The check failed unexpectedly. Try again; if it keeps failing, ask your agent.");
  }
}
