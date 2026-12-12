import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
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

test("Keys: make this computer's key, save its recovery copy, save a working key and a refused one", async ({
  page,
}) => {
  await page.goto(`/?token=${E2E_TOKEN}#keys`);
  await expect(page.getByRole("heading", { name: "Keys" })).toBeVisible();
  await expect(page.getByTestId("not-done")).toContainText("Make this computer's key");

  const lock = page.getByTestId("lock");
  await expect(lock.getByTestId("lock-restore")).toBeVisible();
  await lock.getByRole("button", { name: "Make this computer's key" }).click();
  const recovery = lock.getByTestId("recovery-key");
  await expect(recovery).toHaveText(/^AGE-SECRET-KEY-1/);
  const recoveryKey = (await recovery.textContent()) ?? "";
  await expect(page.getByTestId("not-done")).toContainText("Save your recovery key");
  // No key can be saved until the recovery key is.
  await expect(page.getByTestId("key-cloudflare")).toHaveCount(0);

  // A reload hides it; it can be shown again until it's saved.
  await page.reload();
  await expect(lock.getByTestId("recovery-key")).toHaveCount(0);
  await lock.getByRole("button", { name: "Show the recovery key" }).click();
  await expect(lock.getByTestId("recovery-key")).toHaveText(recoveryKey);
  await lock.getByRole("button", { name: "I've saved it somewhere safe" }).click();
  await expect(lock.getByText("Ready", { exact: true })).toBeVisible();
  await expect(lock).toContainText("this computer's keychain");
  await expect(page.locator("body")).not.toContainText(recoveryKey);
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

  // The store: only on this computer until a synced folder is chosen, then moved and back.
  const store = page.getByTestId("key-store");
  await expect(store.getByTestId("key-store-unsynced")).toBeVisible();
  const { store: where } = (await (await page.request.get("/api/keys")).json()) as {
    store: { dir: string };
  };
  const synced = join(dirname(dirname(where.dir)), "Synced");
  await mkdir(synced, { recursive: true });
  await store.getByLabel("Another synced folder").fill(synced);
  await store.getByRole("button", { name: "Use this folder" }).click();
  await expect(store.getByText("Backed up", { exact: true })).toBeVisible();
  await expect(store).toContainText(join(synced, "chainsaw"));
  await expect(store.getByTestId("key-store-unsynced")).toHaveCount(0);
  await expect(cloudflare.getByText("Works")).toBeVisible();
  await store.getByRole("button", { name: "Move them back to this computer" }).click();
  await expect(store.getByTestId("key-store-unsynced")).toBeVisible();
  await expect(cloudflare.getByText("Works")).toBeVisible();

  // AWS shows the policy to copy.
  await expect(
    page.getByTestId("key-aws").getByRole("button", { name: "Copy the policy" }),
  ).toBeVisible();

  // The Accounts step now counts Cloudflare as proven.
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Accounts/ })
    .click();
  await expect(page.getByTestId("account-cloudflare")).toContainText("Its key works");

  // No key value is ever on the page.
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Keys/ })
    .click();
  for (const secret of ["good-cloudflare-e2e-TOKEN", "revoked-posthog-e2e-TOKEN", recoveryKey]) {
    await expect(page.locator("body")).not.toContainText(secret);
  }
});
