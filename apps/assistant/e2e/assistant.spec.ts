import { expect, test } from "@playwright/test";
import { E2E_TOKEN } from "./constants.ts";

test("Details: derive, validate, save, then hand the idea to a terminal", async ({ page }) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  await expect(page).toHaveURL(/127\.0\.0\.1:4899\/$/); // token dropped from the address bar
  await expect(page.getByRole("heading", { name: "Details" })).toBeVisible();
  await expect(page.getByText("To do", { exact: true })).toBeVisible();
  await expect(page.getByTestId("not-done")).toContainText('name is still "My App"');

  // Store name limit, shown inline before saving.
  await page.fill("#name", "An App Name That Is Far Too Long");
  await expect(page.getByText("must be at most 30 characters for the app stores")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save & continue" })).toBeDisabled();

  await page.fill("#name", "Acme Notes");
  await page.fill("#description", "Notes that sync everywhere.");
  await page.fill("#org", "com.acme");
  await page.fill("#domain", "acme.app");
  // Derived previews follow the inputs.
  await expect(page.locator("#bundleId")).toHaveValue("com.acme.acmenotes");
  await expect(page.locator('[id="domains.api"]')).toHaveValue("api.acme.app");
  await expect(page.locator("#emailFrom")).toHaveValue("Acme Notes <hello@acme.app>");
  // An override sticks, and Reset returns it to the derived value.
  await page.fill("#slug", "notes");
  await page.fill("#name", "Acme Notes");
  await expect(page.locator("#slug")).toHaveValue("notes");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(page.locator("#slug")).toHaveValue("acme-notes");

  // The marketing site can't be unticked.
  await expect(page.getByLabel("Marketing website")).toBeDisabled();
  await page.getByLabel("Mac App Store").click(); // untick

  await page.getByRole("button", { name: "Save & continue" }).click();
  await expect(page.getByRole("heading", { name: "GitHub" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Details/ }).getByLabel("done")).toBeVisible();

  // GitHub (fake gh): a private repo named after the slug; the template's origin becomes upstream.
  await expect(page.getByText(/still points at the chainsaw template/)).toBeVisible();
  await page.getByRole("button", { name: "Create private repository octo/acme-notes" }).click();
  await expect(page.getByRole("heading", { name: "Idea" })).toBeVisible();
  await expect(page.getByRole("button", { name: /GitHub/ }).getByLabel("done")).toBeVisible();

  const config = await page.request.get("/api/config");
  expect(await config.json()).toMatchObject({
    ok: true,
    config: {
      name: "Acme Notes",
      destinations: ["ios", "android", "macDirect", "microsoftStore", "windowsDirect", "web"],
    },
  });

  // Idea: the prompt carries the saved details; a terminal tab opens with it typed.
  await expect(page.getByTestId("idea-prompt")).toContainText("Acme Notes: Notes that sync");
  await page.getByRole("button", { name: "New terminal" }).click();
  const terminal = page.locator(".xterm-rows");
  await expect(terminal).toBeVisible();
  // Type once the shell has drawn its prompt: keys sent sooner are lost (PowerShell starts slowly).
  await expect(terminal).toHaveText(/\S/, { timeout: 15_000 });
  // PowerShell (psmux on Windows) has no $((…)); $(…) evaluates the sum there.
  const sum = process.platform === "win32" ? "$(40+2)" : "$((40+2))";
  await page.locator(".xterm-helper-textarea").pressSequentially(`echo hi-${sum}\n`);
  await expect(terminal).toContainText("hi-42");
});
