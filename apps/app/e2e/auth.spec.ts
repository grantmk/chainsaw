import { expect, test, type Page } from "@playwright/test";
import { clearMailpit, latestCode } from "./mailpit.ts";

async function signIn(page: Page, email: string) {
  await clearMailpit();
  await page.goto("/");
  await page.getByTestId("email").fill(email);
  await page.getByTestId("send-code").click();
  await page.getByTestId("code").fill(await latestCode(email));
  await page.getByTestId("verify").click();
}

test("sign in with an emailed code, open the debug menu, sign out", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  await signIn(page, "admin@example.com");
  await expect(page.getByText("Hello, Ada Admin")).toBeVisible();

  await page.getByTestId("open-settings").click();
  for (let i = 0; i < 7; i++) await page.getByTestId("version").click();
  await expect(page.getByText("Recent requests")).toBeVisible();
  await expect(page.getByText(/GET \/v1\/me · [0-9a-f-]{36}/)).toBeVisible();

  await page.goBack();
  await page.getByTestId("sign-out").click();
  await expect(page.getByTestId("email")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("a new user can delete their account", async ({ page }) => {
  const email = `delete-me-${Date.now()}@example.com`;
  await signIn(page, email);
  await expect(page.getByText(`Hello, ${email}`)).toBeVisible();
  await page.getByTestId("open-settings").click();
  await clearMailpit();
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("delete-account").click();
  // Deletion is confirmed with a fresh emailed code.
  await page.getByTestId("delete-code").fill(await latestCode(email));
  await page.getByTestId("confirm-delete").click();
  await expect(page.getByTestId("email")).toBeVisible();
});
