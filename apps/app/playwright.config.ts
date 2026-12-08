/**
 * Browser end-to-end tests for the web build, against a real API, worker and Mailpit.
 * Prerequisites: `pnpm services:up`, migrations + seed, API (`dev`) and worker (`dev:worker`) running,
 * and the web build served on :8081 (`pnpm export:web && npx serve -s dist -l 8081`).
 * `chainsaw ship` will start all of this itself (docs/ROADMAP.md, Phase 6b).
 */
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  retries: 0,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8081",
    trace: "off",
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
      : {}),
  },
  projects: [{ name: "mobile-web", use: { ...devices["Pixel 7"] } }],
});
