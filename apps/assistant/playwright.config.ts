import { defineConfig } from "@playwright/test";

// The Assistant end to end: starts its own server on a temp copy of the config (e2e/serve.ts).
export default defineConfig({
  testDir: "e2e",
  globalTeardown: "./e2e/teardown.ts",
  timeout: 30_000,
  // The specs share one Assistant (and its Infisical stand-in): one at a time, in file order.
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:4899",
    trace: "off",
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } }
      : {}),
  },
  webServer: {
    command: "tsx e2e/serve.ts",
    url: "http://127.0.0.1:4899/api/config",
    // Answers 401 without the token, which Playwright counts as up.
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
