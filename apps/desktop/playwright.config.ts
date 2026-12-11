import { defineConfig } from "@playwright/test";

// The built desktop app, driven over WebView2's debugging port (see e2e/desktop.spec.ts).
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  retries: 0,
  workers: 1,
  use: { trace: "off" },
});
