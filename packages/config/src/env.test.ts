import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EnvError, parseEnv } from "./env.ts";

const base = {
  APP_ENV: "development",
  DATABASE_URL: "postgres://chainsaw:chainsaw@localhost:5432/chainsaw",
  API_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: "x".repeat(32),
  SMTP_URL: "smtp://localhost:1025",
};
const production = {
  ...base,
  APP_ENV: "production",
  API_URL: "https://api.example.com",
  SMTP_URL: "",
  POSTHOG_KEY: "phc_test",
  SES_REGION: "eu-west-1",
  SES_SNS_TOPIC_ARN: "arn:aws:sns:eu-west-1:1:ses",
};

describe("parseEnv", () => {
  it("accepts a minimal development env and fills defaults", () => {
    const env = parseEnv(base);
    expect(env).toMatchObject({ APP_ENV: "development", PORT: 3000, LOG_LEVEL: "info" });
    expect(env.APP_VERSION).toBe("0.0.0-dev");
  });

  it("treats empty optional values as unset", () => {
    const env = parseEnv({ ...base, POSTHOG_KEY: "", POSTHOG_HOST: "" });
    expect(env.POSTHOG_KEY).toBeUndefined();
    expect(env.POSTHOG_HOST).toBeUndefined();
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
    const env = parseEnv(production);
    expect(env.APP_ENV).toBe("production");
  });

  it("splits comma-separated lists", () => {
    const env = parseEnv({ ...base, WEB_ORIGINS: "http://localhost:8081, http://localhost:5173" });
    expect(env.WEB_ORIGINS).toEqual(["http://localhost:8081", "http://localhost:5173"]);
  });

  it("requires an email allowlist in staging", () => {
    expect(() => parseEnv({ ...production, APP_ENV: "staging" })).toThrowError(/EMAIL_ALLOWLIST/);
    expect(
      parseEnv({ ...production, APP_ENV: "staging", EMAIL_ALLOWLIST: "@example.com" })
        .EMAIL_ALLOWLIST,
    ).toEqual(["@example.com"]);
  });

  it("requires social provider id and secret together", () => {
    expect(() => parseEnv({ ...base, GOOGLE_CLIENT_ID: "id" })).toThrowError(
      /GOOGLE_CLIENT_SECRET/,
    );
  });

  it("rejects the .env.example placeholder secret", () => {
    expect(() =>
      parseEnv({ ...base, BETTER_AUTH_SECRET: "change-me-to-32-plus-random-characters" }),
    ).toThrowError(/BETTER_AUTH_SECRET/);
  });

  it("requires https, bare origins and bounce handling outside development", () => {
    expect(() => parseEnv({ ...production, API_URL: "http://api.example.com" })).toThrowError(
      /API_URL/,
    );
    expect(() => parseEnv({ ...base, WEB_ORIGINS: "https://app.example.com/" })).toThrowError(
      /WEB_ORIGINS/,
    );
    expect(() => parseEnv({ ...production, SES_SNS_TOPIC_ARN: "" })).toThrowError(
      /SES_SNS_TOPIC_ARN/,
    );
  });

  it("defaults the client IP header per environment", () => {
    expect(parseEnv(base).CLIENT_IP_HEADER).toBe("x-forwarded-for");
    expect(parseEnv(production).CLIENT_IP_HEADER).toBe("cf-connecting-ip");
    expect(parseEnv({ ...production, CLIENT_IP_HEADER: "x-real-ip" }).CLIENT_IP_HEADER).toBe(
      "x-real-ip",
    );
  });

  it("rate-limits auth everywhere except development unless overridden", () => {
    expect(parseEnv(base).AUTH_RATE_LIMIT).toBe("off");
    expect(parseEnv(production).AUTH_RATE_LIMIT).toBe("on");
    expect(parseEnv({ ...base, AUTH_RATE_LIMIT: "on" }).AUTH_RATE_LIMIT).toBe("on");
  });

  it("accepts every .env.example key left empty (empty means default)", () => {
    const example = readFileSync(new URL("../../../.env.example", import.meta.url), "utf8");
    const empties = Object.fromEntries(
      example
        .split("\n")
        .filter((line) => /^[A-Z_]+=$/.test(line))
        .map((line) => [line.slice(0, -1), ""]),
    );
    expect(Object.keys(empties)).toContain("AUTH_RATE_LIMIT");
    expect(() => parseEnv({ ...base, ...empties })).not.toThrow();
  });
});
