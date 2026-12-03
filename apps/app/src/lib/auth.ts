import { expoClient } from "@better-auth/expo/client";
import { emailOTPClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { config } from "./config.ts";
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
    onError: (ctx) => {
      if (ctx.response.status === 426) useUpgradeStore.getState().markRequired();
    },
  },
  plugins: [
    emailOTPClient(),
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
