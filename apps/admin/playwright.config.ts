/**
 * Browser end-to-end tests for the admin dashboard, against the real API, worker and Mailpit.
 * Prerequisites: `pnpm services:up`, migrations + seed, the API and worker running (`pnpm dev`).
 * Starts the admin's Vite server itself unless one is already running.
 */
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig, devices } from "@playwright/test";

const envFile = new URL("../../.env", import.meta.url);
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const port = env.ADMIN_PORT ?? "5180";
process.env.MAILPIT_URL ??= `http://localhost:${env.MAILPIT_UI_PORT ?? "8025"}/api/v1`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? `http://localhost:${port}`,
    trace: "off",
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
      : {}),
  },
  webServer: {
    command: "pnpm exec vite",
    url: `http://localhost:${port}`,
    reuseExistingServer: true,
  },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"] } }],
});
