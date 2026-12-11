/**
 * The desktop apps run this web build inside Tauri (docs/adr/0034-desktop-tauri-shell.md). Their page
 * is on tauri://localhost or http://tauri.localhost, another site from the API, so the API's cookie
 * isn't sent: they keep Better Auth's bearer token instead and send it with every request.
 */
import { Platform } from "react-native";

/** True inside a Tauri window (the webview defines this before any script runs). */
export function isDesktop(): boolean {
  return Platform.OS === "web" && typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const KEY = "chainsaw.bearer";

export const bearerToken = {
  get(): string | null {
    return isDesktop() ? window.localStorage.getItem(KEY) : null;
  },
  set(token: string): void {
    if (isDesktop()) window.localStorage.setItem(KEY, token);
  },
  clear(): void {
    if (isDesktop()) window.localStorage.removeItem(KEY);
  },
};
