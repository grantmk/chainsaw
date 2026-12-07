import { describe, expect, it } from "vitest";
import { portBlock } from "./ports.ts";
import { renderDevEnv } from "./setup-env.ts";

describe("renderDevEnv", () => {
  const example = "A=1\nBETTER_AUTH_SECRET=change-me\nCOMPOSE_PROJECT_NAME=my-app-dev\n";

  it("fills the secret and a Compose project name for this folder", () => {
    const out = renderDevEnv(
      example,
      { slug: "notes", root: "/a/notes", ports: portBlock(0) },
      "s",
    );
    expect(out).toMatch(/^BETTER_AUTH_SECRET=s$/m);
    expect(out).toMatch(/^COMPOSE_PROJECT_NAME=notes-dev-[0-9a-f]{6}$/m);
  });

  // Two checkouts of one app, both on the default ports (one predates the port registry), once
  // shared a database, and cleaning up one deleted the other's.
  it("never gives two folders the same Compose project, even on the same ports", () => {
    const name = (root: string) =>
      /^COMPOSE_PROJECT_NAME=(.*)$/m.exec(
        renderDevEnv(example, { slug: "notes", root, ports: portBlock(0) }),
      )?.[1];
    expect(name("/a/notes")).not.toBe(name("/b/notes"));
    expect(name("/a/notes")).toBe(name("/a/notes"));
  });
});
