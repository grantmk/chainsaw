import { defineConfig } from "vitest/config";

// Server tests only; the UI is covered end to end by Playwright (e2e/).
export default defineConfig({
  test: { include: ["server/**/*.test.ts"] },
});
