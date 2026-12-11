import { defineConfig } from "vitest/config";

// Unit tests only; e2e/ holds Playwright tests (`pnpm test:e2e`).
export default defineConfig({ test: { include: ["scripts/**/*.test.ts"] } });
