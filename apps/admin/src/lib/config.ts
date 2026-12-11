/** Build-time values from vite.config.ts (the repo's .env and chainsaw.config.ts). */
declare const __API_URL__: string;
declare const __APP_URL__: string;
declare const __APP_NAME__: string;
declare const __APP_VERSION__: string;

export const config = {
  apiUrl: __API_URL__,
  /** The web app, opened when an admin views the app as a user. */
  appUrl: __APP_URL__,
  appName: __APP_NAME__,
  version: __APP_VERSION__,
  channel: "admin",
} as const;
