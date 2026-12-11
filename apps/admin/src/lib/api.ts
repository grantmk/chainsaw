import { adminClient, emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { createApiClient } from "@chainsaw/api-client";
import { config } from "./config.ts";

/** Our API (reads); the session is the API's httpOnly cookie. */
export const api = createApiClient({
  baseUrl: config.apiUrl,
  appVersion: config.version,
  channel: config.channel,
});

/** Better Auth: email-code sign-in and the admin plugin's actions (ban, role, impersonate). */
export const authClient = createAuthClient({
  baseURL: config.apiUrl,
  basePath: "/v1/auth",
  fetchOptions: {
    credentials: "include",
    headers: { "x-app-version": config.version, "x-app-channel": config.channel },
    onRequest: (ctx) => {
      ctx.headers.set("x-request-id", globalThis.crypto.randomUUID());
      return ctx;
    },
  },
  plugins: [emailOTPClient(), adminClient()],
});

/** Throws with the API's message when a Better Auth call fails, so react-admin can show it. */
export async function unwrap<T>(
  call: Promise<{ data: T; error: null } | { data: null; error: { message?: string | undefined } }>,
): Promise<T> {
  const result = await call;
  if (result.error) throw new Error(result.error.message ?? "Something went wrong.");
  return result.data;
}
