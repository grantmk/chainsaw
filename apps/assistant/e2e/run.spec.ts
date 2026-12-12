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
