import { describe, expect, it } from "vitest";
import appConfig from "../../../chainsaw.config.ts";
import { placeholderProblems } from "./placeholders.ts";
import { renderDevEnv } from "./setup-env.ts";

describe("renderDevEnv", () => {
  it("fills the secret and a per-app Compose project name", () => {
    const out = renderDevEnv(
      "A=1\nBETTER_AUTH_SECRET=change-me\nCOMPOSE_PROJECT_NAME=my-app-dev\n",
      "notes",
      "s3cr3t",
    );
    expect(out).toBe("A=1\nBETTER_AUTH_SECRET=s3cr3t\nCOMPOSE_PROJECT_NAME=notes-dev\n");
  });
});

describe("placeholderProblems", () => {
  it("flags the template's example values", () => {
    const problems = placeholderProblems(appConfig);
    expect(problems.join("\n")).toMatch(/example\.com/);
    expect(problems.join("\n")).toMatch(/bundleId/);
  });

  it("passes a real config", () => {
    const real = {
      ...appConfig,
      name: "Notes",
      bundleId: "io.acme.notes",
      androidPackage: "io.acme.notes",
      emailFrom: "Notes <hi@acme.io>",
      domains: Object.fromEntries(
        Object.keys(appConfig.domains).map((k) => [k, `${k}.acme.io`]),
      ) as typeof appConfig.domains,
      servers: { staging: "s.acme.io", production: "s.acme.io" },
    };
    expect(placeholderProblems(real)).toEqual([]);
  });
});
