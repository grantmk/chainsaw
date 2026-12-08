import { createApiClient } from "@chainsaw/api-client";
import { authHeaders } from "./auth.ts";
import { config } from "./config.ts";
import { useDebugStore } from "./debug-store.ts";
import { useUpgradeStore } from "./upgrade.ts";

export const api = createApiClient({
  baseUrl: config.apiUrl,
  appVersion: config.appVersion,
  channel: config.channel,
  headers: authHeaders,
  onRequest: (r) => {
    useDebugStore.getState().record(r);
  },
  onUpgradeRequired: () => {
    useUpgradeStore.getState().markRequired();
  },
});
