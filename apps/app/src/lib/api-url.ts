/**
 * The API address for this run of the app. On a phone in development, `localhost` is the phone
 * itself, so the computer's address is taken from where the phone loaded the app (Metro's
 * `hostUri`), keeping the API's own port. Over the cable `localhost` is forwarded and stays; a
 * tunnel address is used as it is; the browser keeps the configured address.
 */
export function apiUrlFor(apiUrl: string, hostUri: string | undefined, os: string): string {
  if (os === "web" || !hostUri) return apiUrl;
  const url = new URL(apiUrl);
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return apiUrl;
  const host = new URL(`http://${hostUri}`).hostname;
  if (host === "localhost" || host === "127.0.0.1") return apiUrl;
  url.hostname = host;
  return url.toString().replace(/\/$/, "");
}
