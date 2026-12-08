import { describe, expect, it } from "vitest";
import { localPatches, ownerOf } from "./template.ts";

// The template's files, as `git ls-tree -r --name-only upstream/main` lists them.
const template = new Set([
  "tools/chainsaw/src/cli.ts",
  "apps/api/src/auth.ts",
  "apps/api/src/app.ts",
  "apps/app/src/app/settings.tsx",
  "packages/db/migrations/0000_init.sql",
  "chainsaw.config.ts",
  "package.json",
  "apps/api/package.json",
  "pnpm-lock.yaml",
  "docs/STACK.md",
  "README.md",
]);

describe("who owns a path (ADR 0031)", () => {
  it("the template owns its tooling and docs, even files it doesn't have yet", () => {
    expect(ownerOf("tools/chainsaw/src/new-command.ts", template)).toBe("template");
    expect(ownerOf("apps/assistant/server/api.ts", template)).toBe("template");
    expect(ownerOf("docs/adr/0031-app-decision.md", template)).toBe("template");
  });

  it("the template owns the framework's files inside the mixed packages", () => {
    expect(ownerOf("apps/api/src/auth.ts", template)).toBe("template");
    expect(ownerOf("apps/app/src/app/settings.tsx", template)).toBe("template");
    expect(ownerOf("packages/db/migrations/0000_init.sql", template)).toBe("template");
    expect(ownerOf("docs/STACK.md", template)).toBe("template");
  });

  it("the app owns its identity, its docs, its migrations and each feature's own files", () => {
    expect(ownerOf("chainsaw.config.ts", template)).toBe("app");
    expect(ownerOf("README.md", template)).toBe("app");
    expect(ownerOf("docs/SPEC.md", template)).toBe("app");
    expect(ownerOf("docs/app/adr/0001-offline-first.md", template)).toBe("app");
    expect(ownerOf("packages/db/app-migrations/0000_notes.sql", template)).toBe("app");
    expect(ownerOf("apps/api/src/routes/notes.ts", template)).toBe("app");
  });

  it("both edit the registration lists, manifests and lock file", () => {
    expect(ownerOf("apps/api/src/app.ts", template)).toBe("shared");
    expect(ownerOf("package.json", template)).toBe("shared");
    expect(ownerOf("apps/api/package.json", template)).toBe("shared");
    expect(ownerOf("pnpm-lock.yaml", template)).toBe("shared");
  });
});

describe("local patches", () => {
  it("are the app's changes to template-owned paths", () => {
    const changed = [
      "apps/api/src/auth.ts",
      "apps/api/src/routes/notes.ts",
      "apps/api/src/app.ts",
      "docs/adr/0031-app-decision.md",
      "chainsaw.config.ts",
    ];
    expect(localPatches(changed, template)).toEqual([
      "apps/api/src/auth.ts",
      "docs/adr/0031-app-decision.md",
    ]);
  });
});
