import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLATFORM_STEPS, platformName, recordResult } from "./platform-check.ts";

const doc = readFileSync(new URL("../../../docs/PLATFORMS.md", import.meta.url), "utf8");
const results = (text: string) =>
  text.slice(text.indexOf("platform-results:start"), text.indexOf("platform-results:end"));

describe("platform check", () => {
  it("documents every step, in order, in docs/PLATFORMS.md", () => {
    const documented = [...doc.matchAll(/^\| \d+ \| `([a-z0-9-]+)` \|/gm)].map((m) => m[1]);
    expect(documented).toEqual(PLATFORM_STEPS.map((step) => step.id));
  });

  it("names platforms the way the results table does", () => {
    expect(platformName("darwin", "arm64")).toBe("macOS arm64");
    expect(platformName("win32", "x64")).toBe("Windows x64");
    expect(platformName("linux", "x64")).toBe("Linux x64");
  });

  it("adds a row per platform, replaces it on the next run and keeps the manual column", () => {
    // Its own table, not the live doc's: a real Windows row there would change what's kept.
    const table = [
      "<!-- platform-results:start -->",
      "| Platform | Result | Commit | Date | OS | Node, pnpm | Terminals | Manual checks |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      "<!-- platform-results:end -->",
    ].join("\n");
    const first = recordResult(table, ["Windows x64", "✅ passed", "`aaaa`"]);
    expect(first).toContain("| Windows x64 | ✅ passed | `aaaa` |  |  |  |  |  |");
    const filled = first.replace(
      "| Windows x64 | ✅ passed | `aaaa` |  |  |  |  |  |",
      "| Windows x64 | ✅ passed | `aaaa` |  |  |  |  | 1–7 ok |",
    );
    const second = recordResult(filled, ["Windows x64", "❌ failed at `api`", "`bbbb`"]);
    expect(second).toContain("| Windows x64 | ❌ failed at `api` | `bbbb` |  |  |  |  | 1–7 ok |");
    expect(results(second).match(/\| Windows x64 \|/g)).toHaveLength(1);
    const both = recordResult(second, ["Linux x64", "✅ passed", "`cccc`"]);
    expect(results(both).match(/^\| (Windows|Linux) x64 \|/gm)).toHaveLength(2);
  });
});
