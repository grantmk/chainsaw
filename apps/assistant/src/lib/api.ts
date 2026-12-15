// Calls to the Assistant's local server. Same origin, so the browser sends our cookie and Origin.
import type { Issue } from "../../shared/api.ts";

export class ApiError extends Error {
  readonly status: number;
  readonly issues: Issue[];

  constructor(status: number, message: string, issues: Issue[]) {
    super(message);
    this.status = status;
    this.issues = issues;
  }
}

function errorOf(body: unknown): { error: string; issues: Issue[] } {
  if (typeof body === "object" && body !== null) {
    const record = body as { error?: unknown; issues?: unknown };
    return {
      error: typeof record.error === "string" ? record.error : "Something went wrong.",
      issues: Array.isArray(record.issues) ? (record.issues as Issue[]) : [],
    };
  }
  return { error: "Something went wrong.", issues: [] };
}

/** `T` is the response shape from shared/api.ts. 422 bodies are returned, not thrown. */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? null : JSON.stringify(body),
  });
  const text = await res.text();
  const parsed: unknown = text ? JSON.parse(text) : null;
  if (!res.ok && res.status !== 422) {
    const { error, issues } = errorOf(parsed);
    throw new ApiError(res.status, error, issues);
  }
  return parsed as T;
}

/** A file's bytes as base64, for the JSON bodies that carry uploads. */
export function base64(bytes: ArrayBuffer): string {
  const all = new Uint8Array(bytes);
  let text = "";
  for (let i = 0; i < all.length; i += 0x8000) {
    text += String.fromCharCode(...all.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
