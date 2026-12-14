/**
 * The API address for this run of the app (docs/adr/0044). On a phone in development, `localhost`
 * is the phone itself, so the computer's address comes from where the phone loaded the app
 * (Metro's `hostUri`), keeping the API's own port. Over the cable `localhost` is forwarded and
 * stays. Through the app's tunnel the app was loaded from `dev.<domain>` (no port), and the API is
 * `https://dev-api.<domain>`. The browser keeps the configured address, so the tab on the computer
 * never goes through the tunnel. Anything unreadable keeps the configured address.
 */
export function apiUrlFor(apiUrl: string, hostUri: string | undefined, os: string): string {
  if (os === "web" || !hostUri) return apiUrl;
  try {
    const url = new URL(apiUrl);
    if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return apiUrl;
    const loaded = new URL(`http://${hostUri}`);
    const host = loaded.hostname;
    if (host === "localhost" || host === "127.0.0.1") return apiUrl;
    if (!loaded.port && host.startsWith("dev.")) return `https://dev-api.${host.slice(4)}`;
    url.hostname = host;
    return url.toString().replace(/\/$/, "");
  } catch {
    return apiUrl;
  }
}
