import Constants from "expo-constants";
import { Platform } from "react-native";

interface Extra {
  appEnv: "development" | "staging" | "production";
  apiUrl: string;
  gitSha: string;
  channel: string;
  posthogKey: string;
  posthogHost: string;
}

const extra = (Constants.expoConfig?.extra ?? {}) as Partial<Extra>;

/** Runtime config for the app (values come from app.config.ts → chainsaw.config.ts + env). */
export const config = {
  appName: Constants.expoConfig?.name ?? "App",
  scheme: String(Constants.expoConfig?.scheme ?? "app"),
  appEnv: extra.appEnv ?? "development",
  appVersion: Constants.expoConfig?.version ?? "0.0.0",
  gitSha: extra.gitSha ?? "dev",
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? "http://localhost:3000",
  /** `web` on the web build; otherwise the distribution channel baked into the build. */
  channel: Platform.OS === "web" ? "web" : (extra.channel ?? "development"),
  posthogKey: extra.posthogKey || undefined,
  posthogHost: extra.posthogHost || undefined,
} as const;
