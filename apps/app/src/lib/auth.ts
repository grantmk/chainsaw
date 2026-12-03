import { expoClient } from "@better-auth/expo/client";
import { adminClient, emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { config } from "./config.ts";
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
      useDebugStore.getState().record({ requestId, method: ctx.method ?? "GET", path });
      return ctx;
    },
    onError: (ctx) => {
      if (ctx.response.status === 426) useUpgradeStore.getState().markRequired();
    },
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

/** Session cookie for our own API calls on native (web sends the cookie automatically). */
export async function authHeaders(): Promise<Record<string, string>> {
  if (Platform.OS === "web") return {};
  const cookie = await authClient.getCookie();
  return cookie ? { cookie } : {};
}
