/**
 * Typed client for our API, used by the app and the admin dashboard. Every request carries a fresh
 * `x-request-id` plus the app's version and distribution channel (docs/DEBUGGING.md), and every
 * response is validated against the shared Zod schemas.
 */
import type { z } from "zod";
import {
  errorResponseSchema,
  healthResponseSchema,
  meResponseSchema,
  type ErrorCode,
  type HealthResponse,
  type MeResponse,
} from "@chainsaw/shared";

export interface ApiClientOptions {
  baseUrl: string;
  appVersion: string;
  channel: string;
  /** Defaults to global fetch. */
  fetch?: typeof fetch;
  /** Extra headers per request, e.g. the session cookie on native. */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  /** Called with every request ID, so the debug menu can show recent ones. */
  onRequest?: (info: { requestId: string; method: string; path: string }) => void;
  /** Called when the API says this app version is too old (HTTP 426). */
  onUpgradeRequired?: () => void;
  /** Request IDs; defaults to crypto.randomUUID. */
  newRequestId?: () => string;
}

/** An API error with the request ID users can quote and support can search for. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | "network_error" | "invalid_response";
  readonly requestId: string;
  readonly fields: Record<string, string[]> | undefined;

  constructor(
    status: number,
    code: ApiError["code"],
    message: string,
    requestId: string,
    fields?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.fields = fields;
  }

  /** Short code to show users, e.g. "ERR-3F9A1C2B". */
  get shortCode(): string {
    return `ERR-${this.requestId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
  }
}

export function createApiClient(options: ApiClientOptions) {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const newRequestId = options.newRequestId ?? (() => globalThis.crypto.randomUUID());

  async function request<T extends z.ZodType>(
    method: string,
    path: string,
    schema: T,
    body?: unknown,
  ): Promise<z.infer<T>> {
    const requestId = newRequestId();
    options.onRequest?.({ requestId, method, path });
    const headers: Record<string, string> = {
      accept: "application/json",
      "x-request-id": requestId,
      "x-app-version": options.appVersion,
      "x-app-channel": options.channel,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(await options.headers?.()),
    };

    let res: Response;
    try {
      res = await doFetch(`${options.baseUrl}${path}`, {
        method,
        headers,
        credentials: "include",
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      throw new ApiError(
        0,
        "network_error",
        `Can't reach the server (${String(error)})`,
        requestId,
      );
    }

    const serverRequestId = res.headers.get("x-request-id") ?? requestId;
    const json: unknown = await res.json().catch(() => undefined);

    if (!res.ok) {
      if (res.status === 426) options.onUpgradeRequired?.();
      const parsed = errorResponseSchema.safeParse(json);
      if (parsed.success) {
        const e = parsed.data.error;
        throw new ApiError(res.status, e.code, e.message, e.requestId, e.fields);
      }
      throw new ApiError(res.status, "invalid_response", `HTTP ${res.status}`, serverRequestId);
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      throw new ApiError(
        res.status,
        "invalid_response",
        "Unexpected response from the server",
        serverRequestId,
      );
    }
    return parsed.data;
  }

  return {
    health: (): Promise<HealthResponse> => request("GET", "/health", healthResponseSchema),
    me: (): Promise<MeResponse> => request("GET", "/v1/me", meResponseSchema),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
