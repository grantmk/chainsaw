import { describe, expect, it } from "vitest";
import appConfig from "../../../chainsaw.config.ts";
import { defineConfig, type AppConfig } from "./app-config.ts";

describe("chainsaw.config.ts", () => {
  it("is valid", () => {
    expect(() => defineConfig(appConfig)).not.toThrow();
  });
});

describe("defineConfig", () => {
  it("lists every problem in one error", () => {
    const bad = { ...appConfig, slug: "Not Kebab", posthogRegion: "asia" } as unknown as AppConfig;
    expect(() => defineConfig(bad)).toThrowError(/slug[\s\S]*posthogRegion/);
  });
});
