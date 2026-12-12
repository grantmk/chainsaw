import { expect, test } from "@playwright/test";
import { E2E_TOKEN } from "./constants.ts";

const key = JSON.stringify({
  type: "service_account",
  project_id: "e2e-project",
  client_email: "reader@e2e-project.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
});

test("Search terms: connect a key, get search terms, read the ideas", async ({ page }) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  await page.getByRole("button", { name: /Search terms/ }).click();
  await expect(page.getByRole("heading", { name: "Search terms" })).toBeVisible();

  // The wrong file is refused in plain words, and its contents never come back.
  await page.getByTestId("key-file").setInputFiles({
    name: "client_secret.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ installed: { client_id: "x", client_secret: "S3CRET" } })),
  });
  await expect(page.getByTestId("key-error")).toContainText("sign-in (OAuth) file");
  await expect(page.locator("body")).not.toContainText("S3CRET");

  await page.getByTestId("key-file").setInputFiles({
    name: "key.json",
    mimeType: "application/json",
    buffer: Buffer.from(key),
  });
  await expect(page.getByTestId("key-email")).toHaveText(
    "reader@e2e-project.iam.gserviceaccount.com",
  );
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open Search Console users" })).toHaveAttribute(
    "href",
    "https://search.google.com/search-console/users",
  );
  await expect(page.locator("body")).not.toContainText("PRIVATE KEY");

  await page.getByRole("button", { name: "Check the connection" }).click();
  await expect(page.getByTestId("connect")).toContainText(
    /Reading sc-domain:(example\.com|acme\.app)/,
  );
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "28 days" }).click();
  await page.getByRole("button", { name: "Get search terms" }).click();
  await expect(page.getByText("Your search terms are ready below.")).toBeVisible({
    timeout: 20_000,
  });

  const ideas = page.getByTestId("idea");
  await expect(ideas.first()).toContainText("Shown, not chosen");
  await expect(ideas.first()).toContainText("envelope budgeting");
  await expect(page.getByText("Almost there")).toBeVisible();

  const terms = page.getByTestId("terms");
  await expect(terms).toContainText("zero based budget");
  await page.getByRole("button", { name: "Show your brand's searches" }).click();
  await expect(terms).toContainText("budgetly login");
  await expect(terms).not.toContainText("zero based budget");

  // The step is done once there's a report.
  await expect(page.getByRole("button", { name: /Search terms/ })).toBeVisible();

  await page.getByRole("button", { name: "Forget the key" }).click();
  await expect(page.getByRole("button", { name: "Choose the key file" })).toBeVisible();
});
