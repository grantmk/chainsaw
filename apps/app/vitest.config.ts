import { defineConfig } from "vitest/config";

// Unit tests for plain logic only; screens are covered end to end by Playwright (e2e/).
export default defineConfig({
  test: { include: ["src/**/*.test.ts"] },
});
