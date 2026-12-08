import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Regression: templates must render when another package runs them with tsx from a directory whose
// tsconfig doesn't configure JSX (e.g. the API worker). Vitest alone didn't catch this.
describe("templates outside this package's tsconfig", () => {
  it("render when run with tsx from the repo root", () => {
    const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));
    const entry = fileURLToPath(new URL("./index.ts", import.meta.url));
    const script = join(mkdtempSync(join(tmpdir(), "emails-runtime-")), "render.mts");
    writeFileSync(
      script,
      `const { renderEmail } = await import(${JSON.stringify(entry)});
       const email = await renderEmail({ template: "otp", props: { appName: "A", code: "987654", purpose: "sign-in", expiresInMinutes: 10 } });
       console.log(email.text.includes("987654") ? "OK" : "MISSING");`,
    );
    const out = execFileSync("pnpm", ["exec", "tsx", script], { cwd: repoRoot, encoding: "utf8" });
    expect(out.trim()).toBe("OK");
  }, 30_000);
});
