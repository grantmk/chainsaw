import { expect, test } from "@playwright/test";
import { E2E_TOKEN } from "./constants.ts";

test("Accounts: tick an account; the step list updates", async ({ page }) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Accounts/ })
    .click();
  await expect(page.getByRole("heading", { name: "Accounts" })).toBeVisible();
  const duns = page.getByTestId("account-duns");
  await expect(duns).toContainText("Up to 30 days");
  await expect(duns.getByRole("link", { name: "Sign up" })).toHaveAttribute(
    "href",
    "https://developer.apple.com/enroll/duns-lookup/",
  );
  await expect(page.getByTestId("not-done")).toContainText("Sign up for D-U-N-S number");
  await duns.getByLabel("I have this account").click();
  await expect(duns.getByLabel("I have this account")).toBeChecked();
  await expect(page.getByTestId("not-done")).not.toContainText("Sign up for D-U-N-S");
});

test("Keys: connect Infisical, save a working key and a refused one", async ({ page }) => {
  await page.goto(`/?token=${E2E_TOKEN}#keys`);
  await expect(page.getByRole("heading", { name: "Keys" })).toBeVisible();
  await expect(page.getByTestId("not-done")).toContainText("Connect Infisical");

  // A wrong secret is explained, and the page never shows it.
  const infisical = page.getByTestId("infisical");
  await infisical.getByLabel("Client ID").fill("e2e-client");
  await infisical.getByLabel("Client Secret").fill("wrong-e2e-secret");
  await infisical.getByRole("button", { name: "Connect" }).click();
  await expect(page.getByTestId("infisical-error")).toContainText(
    "didn't accept the client ID and secret",
  );

  await infisical.getByLabel("Client Secret").fill("good-e2e-secret");
  await infisical.getByRole("button", { name: "Connect" }).click();
  await expect(infisical.getByText("Connected", { exact: true })).toBeVisible();
  await expect(infisical).toContainText("this computer's keychain");

  // Cloudflare: the token works.
  const cloudflare = page.getByTestId("key-cloudflare");
  await expect(cloudflare.getByText("Not saved")).toBeVisible();
  await expect(cloudflare.getByRole("link", { name: "Open Cloudflare" })).toHaveAttribute(
    "href",
    "https://dash.cloudflare.com/?to=/:account/api-tokens",
  );
  await cloudflare.getByLabel("Account ID").fill("acc-e2e");
  await cloudflare.getByLabel("API token").fill("good-cloudflare-e2e-TOKEN");
  await cloudflare.getByRole("button", { name: "Save and check" }).click();
  await expect(cloudflare.getByText("Works")).toBeVisible();
  await expect(page.getByTestId("key-cloudflare-detail")).toHaveText("The token is active.");
  await expect(cloudflare.getByRole("button", { name: "Replace and check" })).toBeVisible();
  await expect(cloudflare.getByLabel("API token")).toHaveValue("");

  // PostHog: refused, with the reason, and still needed.
  const posthog = page.getByTestId("key-posthog");
  await posthog.getByLabel("Personal API key").fill("revoked-posthog-e2e-TOKEN");
  await posthog.getByRole("button", { name: "Save and check" }).click();
  await expect(posthog.getByText("Doesn't work")).toBeVisible();
  await expect(page.getByTestId("key-posthog-detail")).toContainText("PostHog doesn't accept");
  await expect(page.getByTestId("not-done")).toContainText("PostHog: no working key yet.");
  await expect(page.getByTestId("not-done")).not.toContainText("Cloudflare");

  // AWS shows the policy to copy.
  await expect(
    page.getByTestId("key-aws").getByRole("button", { name: "Copy the policy" }),
  ).toBeVisible();

  // The Accounts step now counts Cloudflare and Infisical as proven.
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Accounts/ })
    .click();
  await expect(page.getByTestId("account-cloudflare")).toContainText("Its key works");
  await expect(page.getByTestId("account-infisical")).toContainText("Its key works");

  // No key value is ever on the page.
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Keys/ })
    .click();
  for (const secret of [
    "good-cloudflare-e2e-TOKEN",
    "revoked-posthog-e2e-TOKEN",
    "good-e2e-secret",
  ]) {
    await expect(page.locator("body")).not.toContainText(secret);
  }
});
