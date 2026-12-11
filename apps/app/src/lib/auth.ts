import { expoClient } from "@better-auth/expo/client";
import { adminClient, emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { config } from "./config.ts";
import { bearerToken, isDesktop } from "./desktop.ts";
import { useDebugStore } from "./debug-store.ts";
import { useUpgradeStore } from "./upgrade.ts";

/**
 * Better Auth client. Native apps keep the session in SecureStore (expoClient); the web build uses
 * the API's httpOnly cookie.
 */
export const authClient = createAuthClient({
  baseURL: config.apiUrl,
  basePath: "/v1/auth",
  fetchOptions: {
    credentials: "include",
    headers: { "x-app-version": config.appVersion, "x-app-channel": config.channel },
    // Same tracing as our own API calls: every auth request gets a request ID (docs/DEBUGGING.md).
    onRequest: (ctx) => {
      const requestId = globalThis.crypto.randomUUID();
      ctx.headers.set("x-request-id", requestId);
      const path = new URL(String(ctx.url)).pathname;
      useDebugStore.getState().record({ requestId, method: ctx.method, path });
      return ctx;
    },
    onError: (ctx) => {
      if (ctx.response.status === 426) useUpgradeStore.getState().markRequired();
    },
    // Desktop: keep the bearer token the API returns on sign-in; forget it on sign-out.
    onSuccess: (ctx) => {
      const token = ctx.response.headers.get("set-auth-token");
      if (token) bearerToken.set(token);
      if (/\/(sign-out|delete-user)/.test(new URL(String(ctx.request.url)).pathname)) {
        bearerToken.clear();
      }
    },
    ...(isDesktop()
      ? { auth: { type: "Bearer" as const, token: () => bearerToken.get() ?? "" } }
      : {}),
  },
  plugins: [
    emailOTPClient(),
    // Types for the admin plugin's user fields (role, banned) and admin actions.
    adminClient(),
    ...(Platform.OS === "web"
      ? []
      : [
          expoClient({ scheme: config.scheme, storagePrefix: config.scheme, storage: SecureStore }),
        ]),
  ],
});

/**
 * Credentials for our own API calls: the session cookie on native, the bearer token on desktop
 * (the browser sends the cookie itself on the web).
 */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = bearerToken.get();
  if (token) return { authorization: `Bearer ${token}` };
  if (Platform.OS === "web") return {};
  const cookie = await authClient.getCookie();
  return cookie ? { cookie } : {};
}
