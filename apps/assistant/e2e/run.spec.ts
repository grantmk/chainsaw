import { expect, test } from "@playwright/test";
import { E2E_TOKEN } from "./constants.ts";

test("Run: buttons start and stop parts in the background and say what's happening", async ({
  page,
  context,
}) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  await page.getByRole("button", { name: /Run on this computer/ }).click();
  await expect(page.getByRole("heading", { name: "Run on this computer" })).toBeVisible();

  const server = page.getByTestId("part-server");
  await expect(server.getByText("Stopped", { exact: true })).toBeVisible();
  await server.getByRole("button", { name: "Start" }).click();
  await expect(server.getByText("Running", { exact: true })).toBeVisible({ timeout: 20_000 });

  // Its link opens what it started.
  const opened = context.waitForEvent("page");
  await server.getByRole("link", { name: "Open the pretend server" }).click();
  await expect((await opened).locator("body")).toHaveText("ok");
  await expect(server.getByText("It says ok.")).toBeVisible();

  // The details show what ran.
  await server.getByRole("button", { name: "Show details" }).click();
  await expect(server.getByTestId("log")).toContainText("listening");

  await server.getByRole("button", { name: "Stop" }).click();
  await expect(server.getByText("Stopped", { exact: true })).toBeVisible({ timeout: 20_000 });

  // A failure is explained, with the output open underneath.
  const broken = page.getByTestId("part-broken");
  await broken.getByRole("button", { name: "Try it" }).click();
  await expect(broken.getByText("That didn't work")).toBeVisible({ timeout: 20_000 });
  await expect(broken.getByTestId("log")).toContainText("something went wrong here");
});

test("Run: On your phone offers the cable, Wi-Fi and the tunnel together, and the tunnel opens", async ({
  page,
}) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  await page.getByRole("button", { name: /Run on this computer/ }).click();

  const phone = page.getByTestId("part-phone");
  await expect(phone.getByTestId("hint")).toHaveText("Pixel 8 is plugged in.");
  for (const name of [
    "Install on your Android phone",
    "Open over the cable",
    "Open over Wi-Fi",
    "Open through the tunnel",
  ]) {
    await expect(phone.getByRole("button", { name })).toBeVisible();
  }

  await phone.getByRole("button", { name: "Open through the tunnel" }).click();
  await expect(
    phone.getByText("The app is open on your phone through https://dev.example.com."),
  ).toBeVisible({ timeout: 20_000 });
  const tunnel = page.getByTestId("part-tunnel");
  await expect(tunnel.getByText("Running", { exact: true })).toBeVisible();
  await expect(tunnel.getByTestId("hint")).toHaveText(
    "Your phone reaches this computer at https://dev.example.com.",
  );
  await page.screenshot({ path: "test-results/phone-card.png", fullPage: true });

  await tunnel.getByRole("button", { name: "Close the tunnel" }).click();
  await expect(tunnel.getByText("Stopped", { exact: true })).toBeVisible({ timeout: 20_000 });
});
