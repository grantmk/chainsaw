import { describe, expect, it } from "vitest";
import { scrubError } from "./server.ts";

describe("scrubError", () => {
  it("removes SQL parameters from database errors", () => {
    const err = new Error(
      'Failed query: select * from "email_suppression" where "email" = $1\nparams: person@example.com',
    );
    const scrubbed = scrubError(err) as Error;
    expect(scrubbed.message).not.toContain("person@example.com");
    expect(scrubbed.message).toContain("params: [redacted]");
    expect(scrubbed.stack).not.toContain("person@example.com");
  });

  it("leaves other errors untouched", () => {
    const err = new Error("plain");
    expect(scrubError(err)).toBe(err);
  });
});
