import { expect, test, type Page } from "@playwright/test";
import { clearMailpit, latestCode } from "./mailpit.ts";

async function signIn(page: Page, email: string) {
  await clearMailpit();
  await page.goto("/");
  await page.getByTestId("email-input").fill(email);
  await page.getByTestId("send-code").click();
  await page.getByTestId("code-input").fill(await latestCode(email));
  await page.getByTestId("sign-in").click();
}

test("the tab shows the app's own icon", async ({ page }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="icon"]').getAttribute("href");
  expect(href).toBeTruthy();
  const icon = await page.request.get(new URL(href ?? "", page.url()).href);
  expect(icon.status()).toBe(200);
  expect(icon.headers()["content-type"]).toBe("image/png");
});

test("an admin signs in with an emailed code and sees the dashboard", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await signIn(page, "admin@example.com");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await expect(page.getByTestId("stat-Users")).toHaveText(/^\d+$/);
  expect(pageErrors).toEqual([]);
});

test("someone who isn't an admin is turned away", async ({ page }) => {
  await signIn(page, "user@example.com");
  await expect(page.getByText("That account isn't an admin.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeHidden();
});

test("an admin finds a user, bans and unbans them, and it's in the audit log", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.getByRole("link", { name: "Users" }).click();
  await page.getByPlaceholder("Email or name").fill("new@example.com");
  // The search applies after a short pause; clicking before then would be undone by it.
  await expect(page).toHaveURL(/new%40example\.com/);
  await page.getByRole("cell", { name: "new@example.com" }).click();

  await page.getByTestId("ban-reason").fill("e2e test");
  await page.getByTestId("ban").click();
  await expect(page.getByTestId("unban")).toBeVisible();
  await page.getByTestId("unban").click();
  await expect(page.getByTestId("ban")).toBeVisible();

  await page.getByRole("link", { name: "Audit log" }).click();
  await expect(page.getByRole("cell", { name: "admin.ban-user" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "admin.unban-user" }).first()).toBeVisible();
});

test("an error code from a user can be looked up", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.getByTestId("lookup-input").fill("ERR-00000000");
  await page.getByTestId("lookup-submit").click();
  await expect(page.getByTestId("lookup-result")).toContainText("Nothing in the database");
});

test("an admin views the app as a user, then stops", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.getByRole("link", { name: "Users" }).click();
  await page.getByPlaceholder("Email or name").fill("user@example.com");
  await expect(page).toHaveURL(/user%40example\.com/);
  await page.getByRole("cell", { name: "user@example.com" }).click();
  // Opens the web app in a new tab as that user; this tab shows who you're viewing as.
  const popup = page.waitForEvent("popup");
  await page.getByTestId("impersonate").click();
  await (await popup).close();
  await expect(page.getByText("You're viewing the app as user@example.com")).toBeVisible();
  await page.getByTestId("stop-impersonating").click();
  // Back where they were, as themselves.
  await expect(page.getByRole("heading", { name: "User user@example.com" })).toBeVisible();
});
