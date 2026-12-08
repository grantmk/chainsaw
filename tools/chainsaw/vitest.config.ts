import { defineConfig } from "vitest/config";

// 30s: many tests drive real git in throwaway repos, and on Windows each process start is slow;
// under `pnpm check`'s parallel run they passed 5s (the default). See docs/DEBUGGING.md.
export default defineConfig({
  test: { testTimeout: 30_000 },
});
