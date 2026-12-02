import { describe, expect, it } from "vitest";
import { EnvError, parseEnv } from "./env.ts";

const base = {
  APP_ENV: "development",
  DATABASE_URL: "postgres://chainsaw:chainsaw@localhost:5432/chainsaw",
};

describe("parseEnv", () => {
  it("accepts a minimal development env and fills defaults", () => {
    const env = parseEnv(base);
    expect(env).toMatchObject({ APP_ENV: "development", PORT: 3000, LOG_LEVEL: "info" });
    expect(env.APP_VERSION).toBe("0.0.0-dev");
  });

  it("treats empty optional values as unset", () => {
    const env = parseEnv({ ...base, POSTHOG_KEY: "", POSTHOG_HOST: "", SMTP_URL: "" });
    expect(env.POSTHOG_KEY).toBeUndefined();
    expect(env.SMTP_URL).toBeUndefined();
  });

  it("names every invalid key at once", () => {
    try {
      parseEnv({ APP_ENV: "prod", DATABASE_URL: "mysql://x", PORT: "99999" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvError);
      const problems = (error as EnvError).problems.join("\n");
      expect(problems).toContain("APP_ENV");
      expect(problems).toContain("DATABASE_URL");
      expect(problems).toContain("PORT");
    }
  });

  it("requires PostHog and forbids Mailpit outside development", () => {
    expect(() =>
      parseEnv({ ...base, APP_ENV: "production", SMTP_URL: "smtp://localhost:1025" }),
    ).toThrowError(/POSTHOG_KEY[\s\S]*SMTP_URL|SMTP_URL[\s\S]*POSTHOG_KEY/);
  });

  it("accepts a valid production env", () => {
    const env = parseEnv({ ...base, APP_ENV: "production", POSTHOG_KEY: "phc_test" });
    expect(env.APP_ENV).toBe("production");
  });
});
