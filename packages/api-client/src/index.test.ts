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
