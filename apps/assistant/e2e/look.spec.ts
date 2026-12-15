import { expect, test } from "@playwright/test";
import sharp from "sharp";
import { E2E_TOKEN } from "./constants.ts";

function picture(width: number, height = width): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><circle cx="${String(width / 2)}" cy="${String(height / 2)}" r="${String(Math.min(width, height) / 4)}" fill="#e11d48"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

test("Look: choose a picture, see every icon made from it, change the colours", async ({
  page,
}) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Look/ })
    .click();
  await expect(page.getByRole("heading", { name: "Look" })).toBeVisible();
  await expect(page.getByTestId("not-done")).toContainText("Add your app's icon");

  // A picture that won't do is turned down, with the reason.
  await page.getByTestId("icon-file").setInputFiles({
    name: "wide.png",
    mimeType: "image/png",
    buffer: await picture(1200, 1024),
  });
  await expect(page.getByTestId("icon-error")).toHaveText(
    "The picture must be square: this one is 1200 × 1024 pixels.",
  );

  await page.getByTestId("icon-file").setInputFiles({
    name: "icon.png",
    mimeType: "image/png",
    buffer: await picture(1024),
  });
  const previews = page.getByTestId("icon-previews");
  await expect(previews).toBeVisible({ timeout: 30_000 });
  for (const name of [
    "iPhone icon",
    "Android icon",
    "Opening screen picture",
    "Browser tab icon",
  ]) {
    // Each preview is a real made file: loaded, with a size.
    await expect
      .poll(() => previews.getByAltText(name).evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  }
  await expect(page.getByTestId("not-done")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Look/ })).toContainText("Look");
  await expect(page.getByLabel("done").first()).toBeVisible();

  // A colour that isn't one can't be saved.
  const background = page.getByLabel("Icon background", { exact: true });
  await background.fill("cream");
  await expect(page.getByText("Write each colour as #")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save colours" })).toBeDisabled();

  await background.fill("#FFEECC");
  await page.getByRole("button", { name: "Save colours" }).click();
  await expect(page.getByText("Making the icons…")).toBeVisible();
  await expect(page.getByText("Making the icons…")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Save colours" })).toBeDisabled();
  await expect(page.getByText("Something went wrong")).toHaveCount(0);
  const config = (await (await page.request.get("/api/config")).json()) as {
    config: { brand: { background: string } };
  };
  expect(config.config.brand.background).toBe("#FFEECC");
});
