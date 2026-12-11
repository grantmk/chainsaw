import { describe, expect, it, vi } from "vitest";
import { ApiError, createApiClient } from "./index.ts";

function fakeFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status, headers }));
}

const base = {
  baseUrl: "https://api.test",
  appVersion: "1.2.3",
  channel: "web",
  newRequestId: () => "req-0001-aaaa",
};

describe("createApiClient", () => {
  it("sends request ID, version and channel headers and validates the response", async () => {
    const fetch = fakeFetch(200, {
      user: { id: "u1", email: "a@b.co", name: "A", emailVerified: true },
    });
    const onRequest = vi.fn();
    const api = createApiClient({ ...base, fetch, onRequest });
    const me = await api.me();
    expect(me.user.id).toBe("u1");
    const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toMatchObject({
      "x-request-id": "req-0001-aaaa",
      "x-app-version": "1.2.3",
      "x-app-channel": "web",
    });
    expect(onRequest).toHaveBeenCalledWith({
      requestId: "req-0001-aaaa",
      method: "GET",
      path: "/v1/me",
    });
  });

  it("turns API errors into ApiError with the server's request ID and a short code", async () => {
    const api = createApiClient({
      ...base,
      fetch: fakeFetch(401, {
        error: { code: "unauthorized", message: "Sign in", requestId: "3f9a1c2b-0000" },
      }),
    });
    const error = await api.me().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, code: "unauthorized", requestId: "3f9a1c2b-0000" });
    expect((error as ApiError).shortCode).toBe("ERR-3F9A1C2B");
  });

  it("calls onUpgradeRequired on HTTP 426", async () => {
    const onUpgradeRequired = vi.fn();
    const api = createApiClient({
      ...base,
      onUpgradeRequired,
      fetch: fakeFetch(426, {
        error: { code: "upgrade_required", message: "Update", requestId: "r" },
      }),
    });
    await expect(api.me()).rejects.toMatchObject({ code: "upgrade_required" });
    expect(onUpgradeRequired).toHaveBeenCalledOnce();
  });

  it("rejects responses that don't match the schema", async () => {
    const api = createApiClient({ ...base, fetch: fakeFetch(200, { user: { id: 1 } }) });
    await expect(api.me()).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("reports network failures with the request ID", async () => {
    const fetch = vi.fn(async () => Promise.reject(new TypeError("offline")));
    const api = createApiClient({ ...base, fetch });
    await expect(api.health()).rejects.toMatchObject({
      code: "network_error",
      requestId: "req-0001-aaaa",
    });
  });
});

describe("admin methods", () => {
  it("builds the list query and validates the page", async () => {
    const fetch = fakeFetch(200, { data: [], total: 0 });
    const api = createApiClient({ ...base, fetch });
    const page = await api.admin.users({ page: 2, perPage: 10, q: "a b", sort: undefined });
    expect(page.total).toBe(0);
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.test/v1/admin/users?page=2&perPage=10&q=a+b");
  });

  it("encodes the request ID being looked up", async () => {
    const fetch = fakeFetch(200, { query: "3f9a1c2b", audit: [], emails: [] });
    const api = createApiClient({ ...base, fetch });
    await api.admin.request(" ERR-3F9A1C2B ");
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.test/v1/admin/requests/ERR-3F9A1C2B");
  });
});

describe("an app's own admin list", () => {
  it("reads any /v1/admin/<resource> list of rows with ids", async () => {
    const fetch = fakeFetch(200, { data: [{ id: 1, title: "x" }], total: 1 });
    const api = createApiClient({ ...base, fetch });
    const page = await api.admin.list("notes", { page: 1 });
    expect(page.data[0]).toMatchObject({ id: 1, title: "x" });
    const [url] = fetch.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.test/v1/admin/notes?page=1");
  });
});
