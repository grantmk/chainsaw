import { describe, expect, it } from "vitest";
import { renderEmail } from "./index.ts";

describe("renderEmail", () => {
  it("renders the OTP email as HTML and plain text", async () => {
    const email = await renderEmail({
      template: "otp",
      props: { appName: "My App", code: "123456", purpose: "sign-in", expiresInMinutes: 10 },
    });
    expect(email.subject).toBe("Your sign-in code for My App");
    expect(email.html).toContain("123456");
    expect(email.text).toContain("123456");
    expect(email.text).not.toContain("<");
  });
});
