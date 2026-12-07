import { describe, expect, it } from "vitest";
import { portBlock } from "./ports.ts";
import { renderDevEnv } from "./setup-env.ts";

describe("renderDevEnv", () => {
  it("fills the secret and a per-app Compose project name", () => {
    const out = renderDevEnv(
      "A=1\nBETTER_AUTH_SECRET=change-me\nCOMPOSE_PROJECT_NAME=my-app-dev\n",
      "notes",
      portBlock(0),
      "s3cr3t",
    );
    expect(out).toBe("A=1\nBETTER_AUTH_SECRET=s3cr3t\nCOMPOSE_PROJECT_NAME=notes-dev\n");
  });
});
