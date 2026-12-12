import { exportPKCS8, generateKeyPair } from "jose";
import { describe, expect, it } from "vitest";
import type { AppConfig } from "@chainsaw/config/app";
import { accountsFor, cleanValues, KEYS, keysFor, missingKeys } from "./catalog.ts";
import { fakeFetch, on } from "./fake-fetch.ts";
import { verifyKey, type VerifyContext } from "./verify.ts";

const config = {
  name: "Budgetly",
  posthogRegion: "eu",
  destinations: ["ios", "android", "web"],
} as unknown as AppConfig;

const must = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error("missing");
  return value;
};

function ctx(...routes: Parameters<typeof fakeFetch>): VerifyContext & {
  calls: ReturnType<typeof fakeFetch>["calls"];
} {
  const { fetch, calls } = fakeFetch(...routes);
  return { fetch, config, repo: { owner: "acme", name: "budgetly" }, calls };
}

describe("catalog", () => {
  it("asks only for the keys the destinations need", () => {
    const web = { ...config, destinations: ["web"] } as AppConfig;
    const ids = keysFor(web).map((k) => k.id);
    expect(ids).toEqual(["cloudflare", "aws", "hetzner", "digitalocean", "github", "posthog"]);
    expect(keysFor(config).map((k) => k.id)).toContain("apple");
    expect(keysFor(config).map((k) => k.id)).toContain("google-play");
    expect(keysFor(config).map((k) => k.id)).not.toContain("microsoft");
  });

  it("needs one server provider, not both", () => {
    const web = { ...config, destinations: ["web"] } as AppConfig;
    const passed = { cloudflare: true, aws: true, hetzner: true, github: true, posthog: true };
    expect(missingKeys(web, passed)).toEqual([]);
    expect(missingKeys(web, { ...passed, hetzner: false })).toEqual(["A server provider"]);
  });

  it("lists accounts by destination, D-U-N-S first when a store needs it", () => {
    expect(accountsFor(config)[0]?.id).toBe("duns");
    const web = { ...config, destinations: ["web"] } as AppConfig;
    const ids = accountsFor(web).map((a) => a.id);
    expect(ids).not.toContain("duns");
    expect(ids).not.toContain("apple");
    expect(ids).toContain("infisical");
  });

  it("trims pasted values but keeps a file's lines, with Windows line ends made plain", () => {
    const apple = must(KEYS.find((k) => k.id === "apple"));
    expect(
      cleanValues(apple, {
        ASC_KEY_ID: "  ABC123 \n",
        ASC_ISSUER_ID: "\tissuer ",
        ASC_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\r\nabc\r\n-----END PRIVATE KEY-----\r\n",
      }),
    ).toEqual({
      ASC_KEY_ID: "ABC123",
      ASC_ISSUER_ID: "issuer",
      ASC_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
    });
  });

  it("refuses unknown or missing fields", () => {
    const posthog = must(KEYS.find((k) => k.id === "posthog"));
    expect(() => cleanValues(posthog, {})).toThrow(/Personal API key/);
    expect(() => cleanValues(posthog, { POSTHOG_PERSONAL_API_KEY: "x", OTHER: "y" })).toThrow(
      /OTHER/,
    );
  });
});

describe("Cloudflare", () => {
  it("verifies a user token", async () => {
    const c = ctx(
      on("GET api.cloudflare.com/client/v4/user/tokens/verify", {
        json: { success: true, result: { id: "t", status: "active" } },
      }),
    );
    expect(
      await verifyKey(
        "cloudflare",
        { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: "tok" },
        c,
      ),
    ).toMatchObject({ ok: true });
    expect(c.calls[0]?.headers.get("authorization")).toBe("Bearer tok");
  });

  it("verifies an account token on the account's own endpoint", async () => {
    const c = ctx(
      on("GET api.cloudflare.com/client/v4/accounts/acc/tokens/verify", {
        json: { success: true, result: { status: "active" } },
      }),
    );
    expect(
      await verifyKey(
        "cloudflare",
        { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: "cfat_abc" },
        c,
      ),
    ).toMatchObject({ ok: true });
  });

  it("refuses a disabled or unknown token in plain words", async () => {
    const c = ctx(
      on("GET api.cloudflare.com/client/v4/user/tokens/verify", {
        status: 401,
        json: { success: false, errors: [{ code: 1000, message: "Invalid API Token" }] },
      }),
    );
    const result = await verifyKey(
      "cloudflare",
      { CLOUDFLARE_ACCOUNT_ID: "acc", CLOUDFLARE_API_TOKEN: "nope" },
      c,
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/Cloudflare doesn't accept this token/);
  });
});

describe("AWS", () => {
  const xml = (arn: string) =>
    `<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>${arn}</Arn><UserId>X</UserId><Account>123</Account></GetCallerIdentityResult></GetCallerIdentityResponse>`;

  it("signs GetCallerIdentity and names the user", async () => {
    const c = ctx(
      on("POST sts.amazonaws.com/", { text: xml("arn:aws:iam::123:user/chainsaw/bootstrap") }),
    );
    const result = await verifyKey(
      "aws",
      { AWS_ACCESS_KEY_ID: "AKIAEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret" },
      c,
    );
    expect(result).toMatchObject({ ok: true });
    expect(result.detail).toContain("arn:aws:iam::123:user/chainsaw/bootstrap");
    expect(c.calls[0]?.headers.get("authorization")).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE\/\d{8}\/us-east-1\/sts\/aws4_request/,
    );
    expect(c.calls[0]?.body).toBe("Action=GetCallerIdentity&Version=2011-06-15");
  });

  it("refuses root keys", async () => {
    const c = ctx(on("POST sts.amazonaws.com/", { text: xml("arn:aws:iam::123:root") }));
    const result = await verifyKey(
      "aws",
      { AWS_ACCESS_KEY_ID: "AKIA", AWS_SECRET_ACCESS_KEY: "s" },
      c,
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/root/);
  });

  it("explains a rejected key", async () => {
    const c = ctx(
      on("POST sts.amazonaws.com/", {
        status: 403,
        text: "<ErrorResponse><Error><Code>InvalidClientTokenId</Code><Message>The security token included in the request is invalid.</Message></Error></ErrorResponse>",
      }),
    );
    const result = await verifyKey(
      "aws",
      { AWS_ACCESS_KEY_ID: "AKIA", AWS_SECRET_ACCESS_KEY: "s" },
      c,
    );
    expect(result).toMatchObject({ ok: false });
    expect(result.detail).toMatch(/AWS doesn't accept this access key/);
  });
});

describe("server providers", () => {
  it("Hetzner and DigitalOcean", async () => {
    const ok = ctx(
      on("GET api.hetzner.cloud/v1/locations", { json: { locations: [] } }),
      on("GET api.digitalocean.com/v2/account", { json: { account: { email: "a@b.c" } } }),
    );
    expect(await verifyKey("hetzner", { HCLOUD_TOKEN: "h" }, ok)).toMatchObject({ ok: true });
    expect(await verifyKey("digitalocean", { DIGITALOCEAN_TOKEN: "d" }, ok)).toMatchObject({
      ok: true,
    });
    const bad = ctx(on("GET api.hetzner.cloud/v1/locations", { status: 401, json: {} }));
    expect(await verifyKey("hetzner", { HCLOUD_TOKEN: "h" }, bad)).toMatchObject({ ok: false });
  });
});

describe("GitHub", () => {
  it("needs admin on the app's repository", async () => {
    const admin = ctx(
      on("GET api.github.com/repos/acme/budgetly", {
        json: { full_name: "acme/budgetly", permissions: { admin: true } },
      }),
    );
    expect(await verifyKey("github", { GITHUB_TOKEN: "g" }, admin)).toMatchObject({ ok: true });

    const readOnly = ctx(
      on("GET api.github.com/repos/acme/budgetly", {
        json: { full_name: "acme/budgetly", permissions: { admin: false, pull: true } },
      }),
    );
    const result = await verifyKey("github", { GITHUB_TOKEN: "g" }, readOnly);
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/Administration/);
  });

  it("without the app's repository yet, checks the token alone", async () => {
    const c = { ...ctx(on("GET api.github.com/user", { json: { login: "octo" } })), repo: null };
    expect(await verifyKey("github", { GITHUB_TOKEN: "g" }, c)).toMatchObject({ ok: true });
  });
});

describe("App Store Connect", () => {
  it("signs an ES256 token from the .p8 and lists one app", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    const p8 = await exportPKCS8(privateKey);
    const c = ctx(on("GET api.appstoreconnect.apple.com/v1/apps", { json: { data: [] } }));
    const result = await verifyKey(
      "apple",
      { ASC_KEY_ID: "KEY123", ASC_ISSUER_ID: "issuer-uuid", ASC_PRIVATE_KEY: p8 },
      c,
    );
    expect(result).toMatchObject({ ok: true });
    const jwt = c.calls[0]?.headers.get("authorization")?.replace("Bearer ", "") ?? "";
    const [header, payload] = jwt
      .split(".")
      .slice(0, 2)
      .map(
        (part) => JSON.parse(Buffer.from(part, "base64url").toString()) as Record<string, unknown>,
      );
    expect(header).toMatchObject({ alg: "ES256", kid: "KEY123", typ: "JWT" });
    expect(payload).toMatchObject({ iss: "issuer-uuid", aud: "appstoreconnect-v1" });
    expect(Number(payload?.exp) - Number(payload?.iat)).toBeLessThanOrEqual(20 * 60);
  });

  it("explains a key file that isn't a private key", async () => {
    const c = ctx();
    const result = await verifyKey(
      "apple",
      { ASC_KEY_ID: "K", ASC_ISSUER_ID: "I", ASC_PRIVATE_KEY: "not a key" },
      c,
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/\.p8/);
    expect(c.calls).toHaveLength(0);
  });
});

describe("Google Play", () => {
  it("exchanges a service account token for the Play scope", async () => {
    const { privateKey } = await generateKeyPair("RS256", { extractable: true });
    const key = JSON.stringify({
      type: "service_account",
      client_email: "play@proj.iam.gserviceaccount.com",
      private_key: await exportPKCS8(privateKey),
    });
    const c = ctx(on("POST oauth2.googleapis.com/token", { json: { access_token: "ya29" } }));
    const result = await verifyKey("google-play", { GOOGLE_PLAY_SERVICE_ACCOUNT: key }, c);
    expect(result).toMatchObject({ ok: true });
    expect(result.detail).toContain("play@proj.iam.gserviceaccount.com");
    const form = new URLSearchParams(c.calls[0]?.body);
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const claims = JSON.parse(
      Buffer.from(form.get("assertion")?.split(".")[1] ?? "", "base64url").toString(),
    ) as Record<string, unknown>;
    expect(claims.scope).toBe("https://www.googleapis.com/auth/androidpublisher");
  });

  it("explains a file that isn't a service account key", async () => {
    const result = await verifyKey(
      "google-play",
      { GOOGLE_PLAY_SERVICE_ACCOUNT: '{"installed":{}}' },
      ctx(),
    );
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/service account/);
  });
});

describe("Microsoft", () => {
  const values = { MS_TENANT_ID: "tenant", MS_CLIENT_ID: "client", MS_CLIENT_SECRET: "secret" };
  const token = on("POST login.microsoftonline.com/tenant/oauth2/token", {
    json: { access_token: "ms" },
  });

  it("counts 'no apps yet' as working", async () => {
    const c = ctx(
      token,
      on("GET manage.devcenter.microsoft.com/v1.0/my/applications", { status: 404, json: {} }),
    );
    expect(await verifyKey("microsoft", values, c)).toMatchObject({ ok: true });
    const form = new URLSearchParams(c.calls[0]?.body);
    expect(form.get("resource")).toBe("https://manage.devcenter.microsoft.com");
  });

  it("explains an app that isn't added in Partner Center", async () => {
    const c = ctx(
      token,
      on("GET manage.devcenter.microsoft.com/v1.0/my/applications", { status: 401, json: {} }),
    );
    const result = await verifyKey("microsoft", values, c);
    expect(result.ok).toBe(false);
    expect(result.detail).toMatch(/Partner Center/);
  });
});

describe("PostHog", () => {
  it("uses the app's region", async () => {
    const c = ctx(on("GET eu.posthog.com/api/users/@me/", { json: { email: "me@x.com" } }));
    expect(await verifyKey("posthog", { POSTHOG_PERSONAL_API_KEY: "phx" }, c)).toMatchObject({
      ok: true,
    });
  });

  it("explains a rejected key", async () => {
    const c = ctx(on("GET eu.posthog.com/api/users/@me/", { status: 401, json: {} }));
    const result = await verifyKey("posthog", { POSTHOG_PERSONAL_API_KEY: "phx" }, c);
    expect(result).toMatchObject({ ok: false });
    expect(result.detail).toMatch(/PostHog doesn't accept/);
  });
});

it("a network failure is a plain sentence, not a crash", async () => {
  const c: VerifyContext = {
    fetch: () => Promise.reject(new TypeError("fetch failed")),
    config,
    repo: null,
  };
  const result = await verifyKey("hetzner", { HCLOUD_TOKEN: "h" }, c);
  expect(result).toEqual({
    ok: false,
    detail: "Couldn't reach Hetzner. Check your internet connection.",
  });
});
