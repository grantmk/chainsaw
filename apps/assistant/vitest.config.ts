import { defineConfig } from "vitest/config";

// Server tests only; the UI is covered end to end by Playwright (e2e/).
// 30s: they drive real git, gh stubs and tmux/psmux processes, and on Windows each process start is
// slow; under the platform check's parallel run several tests passed 5s (the default).
export default defineConfig({
  test: { include: ["server/**/*.test.ts"], testTimeout: 30_000 },
});
