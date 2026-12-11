import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import appConfig from "../../chainsaw.config.ts";

// The repo's .env gives this folder's API URL and the admin's own port (`pnpm bootstrap` picks them).
const envFile = fileURLToPath(new URL("../../.env", import.meta.url));
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const port = Number(process.env.ADMIN_PORT ?? env.ADMIN_PORT ?? 5180);
const appUrl = process.env.APP_WEB_URL ?? `http://localhost:${env.RCT_METRO_PORT ?? "8081"}`;
const pkg = JSON.parse(
  readFileSync(fileURLToPath(new URL("./package.json", import.meta.url)), "utf8"),
) as { version?: string };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  define: {
    // ⏳ Staging/production read /config.json at runtime instead (ROADMAP Phase 6b).
    __API_URL__: JSON.stringify(process.env.API_URL ?? env.API_URL ?? "http://localhost:3000"),
    __APP_URL__: JSON.stringify(appUrl),
    __APP_NAME__: JSON.stringify(appConfig.name),
    __APP_VERSION__: JSON.stringify(process.env.APP_VERSION ?? pkg.version ?? "0.0.0"),
  },
  server: { port, strictPort: true, host: "localhost" },
  preview: { port, strictPort: true, host: "localhost" },
  clearScreen: false,
});
