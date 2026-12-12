import { describe, expect, it } from "vitest";
import { createSearchConsole, SearchConsoleError, type Row } from "./client.ts";
import { KeyFileError, parseKey, type ServiceAccountKey } from "./key.ts";
import { chooseProperty, usersPageUrl } from "./property.ts";

const key: ServiceAccountKey = {
  type: "service_account",
  project_id: "my-project",
  client_email: "reader@my-project.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
};

type Call = { url: string; body: Record<string, unknown> };

function fakeGoogle(answer: (call: Call, n: number) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    const call: Call = {
      url: input instanceof Request ? input.url : input.toString(),
      body: JSON.parse(raw) as Record<string, unknown>,
    };
    calls.push(call);
    const { status = 200, json } = answer(call, calls.length);
    return Promise.resolve(
      new Response(JSON.stringify(json), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  };
  const client = createSearchConsole(key, {
    fetch,
    token: () => Promise.resolve("token"),
  });
  return { calls, client };
}

const rows = (n: number): Row[] =>
  Array.from({ length: n }, (_, i) => ({
    keys: [`q${i}`],
    clicks: 1,
    impressions: 2,
    ctr: 0.5,
    position: 3,
  }));

const request = {
  startDate: "2026-09-01",
  endDate: "2026-11-29",
  dimensions: ["query" as const],
};

describe("query", () => {
  it("pages until a short page", async () => {
    const { calls, client } = fakeGoogle((_c, n) => ({
      json: { rows: rows(n === 1 ? 25000 : 10) },
    }));
    const got = await client.query("sc-domain:example.com", request);
    expect(got).toHaveLength(25010);
    expect(calls.map((c) => c.body.startRow)).toEqual([0, 25000]);
    expect(calls[0]?.body.rowLimit).toBe(25000);
  });

  it("stops at 50,000 rows", async () => {
    const { calls, client } = fakeGoogle(() => ({ json: { rows: rows(25000) } }));
    const got = await client.query("sc-domain:example.com", request);
    expect(calls).toHaveLength(2);
    expect(got).toHaveLength(50000);
  });

  it("encodes the siteUrl in the path", async () => {
    const { calls, client } = fakeGoogle(() => ({ json: {} }));
    expect(await client.query("sc-domain:example.com", request)).toEqual([]);
    expect(calls[0]?.url).toBe(
      "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.com/searchAnalytics/query",
    );
  });

  it("turns a missing position into null", async () => {
    const { client } = fakeGoogle(() => ({
      json: { rows: [{ clicks: 3, impressions: 9, ctr: 0.33 }] },
    }));
    const got = await client.query("sc-domain:example.com", {
      ...request,
      dimensions: [],
      scope: "generativeAi",
    });
    expect(got).toEqual([{ keys: [], clicks: 3, impressions: 9, ctr: 0.33, position: null }]);
  });
});

async function failure(status: number, json: unknown): Promise<SearchConsoleError> {
  const { client } = fakeGoogle(() => ({ status, json }));
  try {
    await client.listSites();
  } catch (error) {
    if (error instanceof SearchConsoleError) return error;
    throw error;
  }
  throw new Error("expected a failure");
}

describe("errors", () => {
  it("maps SERVICE_DISABLED to api-disabled with the project's enable link", async () => {
    const error = await failure(403, {
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message:
          "Google Search Console API has not been used in project 1 before or it is disabled.",
        details: [{ reason: "SERVICE_DISABLED" }],
      },
    });
    expect(error.code).toBe("api-disabled");
    expect(error.link).toBe(
      "https://console.cloud.google.com/apis/library/searchconsole.googleapis.com?project=my-project",
    );
  });

  it("maps 403 to no-access", async () => {
    const error = await failure(403, {
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: "User does not have sufficient permission",
      },
    });
    expect(error.code).toBe("no-access");
  });

  it("maps 429 to busy", async () => {
    const error = await failure(429, { error: { code: 429, status: "RESOURCE_EXHAUSTED" } });
    expect(error.code).toBe("busy");
  });

  it("maps invalid_grant to key-revoked", async () => {
    const client = createSearchConsole(key, {
      fetch: () => Promise.reject(new Error("unused")),
      token: () => Promise.reject(new Error("invalid_grant: Invalid JWT Signature.")),
    });
    await expect(client.listSites()).rejects.toMatchObject({ code: "key-revoked" });
  });

  it("never puts the private key in a message", async () => {
    const error = await failure(500, { error: { code: 500, message: "boom" } });
    expect(error.code).toBe("other");
    expect(error.message).not.toContain("PRIVATE KEY");
  });
});

describe("listSites", () => {
  it("returns sites with their permission", async () => {
    const { client } = fakeGoogle(() => ({
      json: {
        siteEntry: [{ siteUrl: "sc-domain:example.com", permissionLevel: "siteRestrictedUser" }],
      },
    }));
    expect(await client.listSites()).toEqual([
      { siteUrl: "sc-domain:example.com", permissionLevel: "siteRestrictedUser" },
    ]);
  });

  it("returns [] when the account is in no property", async () => {
    const { client } = fakeGoogle(() => ({ json: {} }));
    expect(await client.listSites()).toEqual([]);
  });
});

describe("chooseProperty", () => {
  const site = (siteUrl: string, permissionLevel = "siteRestrictedUser" as const) => ({
    siteUrl,
    permissionLevel,
  });

  it("prefers the Domain property, then https, then www, then http", () => {
    const all = [
      site("http://example.com/"),
      site("https://www.example.com/"),
      site("https://example.com/"),
      site("sc-domain:example.com"),
    ];
    expect(chooseProperty(all, "example.com")?.siteUrl).toBe("sc-domain:example.com");
    expect(chooseProperty(all.slice(0, 3), "example.com")?.siteUrl).toBe("https://example.com/");
    expect(chooseProperty(all.slice(0, 2), "example.com")?.siteUrl).toBe(
      "https://www.example.com/",
    );
    expect(chooseProperty(all.slice(0, 1), "example.com")?.siteUrl).toBe("http://example.com/");
  });

  it("ignores unverified access and other sites", () => {
    expect(
      chooseProperty(
        [
          { siteUrl: "sc-domain:example.com", permissionLevel: "siteUnverifiedUser" },
          site("sc-domain:other.com"),
        ],
        "example.com",
      ),
    ).toBeUndefined();
  });

  it("links to the users page without picking a property when none is known", () => {
    expect(usersPageUrl()).toBe("https://search.google.com/search-console/users");
  });

  it("links to the property's users page", () => {
    expect(usersPageUrl("sc-domain:example.com")).toBe(
      "https://search.google.com/search-console/users?resource_id=sc-domain%3Aexample.com",
    );
  });
});

describe("parseKey", () => {
  const reason = (raw: string) => {
    try {
      parseKey(raw);
    } catch (error) {
      if (error instanceof KeyFileError) return error.reason;
      throw error;
    }
    return "accepted";
  };

  it("accepts a service-account key", () => {
    expect(parseKey(JSON.stringify(key)).client_email).toBe(key.client_email);
  });

  it("names the mistake", () => {
    expect(reason("not json")).toBe("not-json");
    expect(reason(JSON.stringify({ installed: { client_id: "x" } }))).toBe("oauth-client");
    expect(reason(JSON.stringify({ web: { client_id: "x" } }))).toBe("oauth-client");
    expect(reason(JSON.stringify({ type: "authorized_user" }))).toBe("not-service-account");
    expect(reason("x".repeat(20_001))).toBe("too-big");
  });

  it("never repeats the file in its message", () => {
    try {
      parseKey(JSON.stringify({ ...key, private_key: "-----BEGIN RSA nope" }));
    } catch (error) {
      expect(String(error)).not.toContain("BEGIN");
      return;
    }
    throw new Error("expected a failure");
  });
});
