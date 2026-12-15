import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const modules = join(import.meta.dirname, "../../node_modules");

/** The modules a package's built code loads with `import("…")`. */
function dynamicImports(pkg: string, file: string): string[] {
  const code = readFileSync(join(modules, pkg, file), "utf8");
  return [...code.matchAll(/import\(\s*["']([^"']+)["']\s*\)/g)].flatMap((m) =>
    m[1] === undefined ? [] : [m[1]],
  );
}

// On a phone, Metro throws at once for a module that isn't installed, so a library's own
// `.catch` never runs: React catches it mid-render and redraws the whole screen instead.
describe("modules our libraries load on demand are installed", () => {
  it("better-auth's Expo client finds everything it loads", () => {
    const wanted = dynamicImports("@better-auth/expo", "dist/client.js");
    expect(wanted).toContain("expo-network");
    const missing = wanted.filter((name) => !existsSync(join(modules, name, "package.json")));
    expect(missing).toEqual([]);
  });
});
