/**
 * Where the desktop apps (Tauri, docs/adr/0034-desktop-tauri-shell.md) load the web build from: the
 * same for every app, so they're constants rather than .env values. They sign in with a bearer
 * token, because their origin is a different site from the API and its cookie isn't sent.
 */
export const DESKTOP_ORIGINS = [
  "tauri://localhost", // macOS (WKWebView)
  "http://tauri.localhost", // Windows (WebView2)
  "https://tauri.localhost", // Windows with useHttpsScheme
] as const;
