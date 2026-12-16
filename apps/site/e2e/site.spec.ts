import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import appConfig from "../../../chainsaw.config.ts";
import { appLinks } from "@chainsaw/config";

test("the home page links to every place the app is available", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(appConfig.name);
  await expect(page.getByText(appConfig.description).first()).toBeVisible();
  for (const link of appLinks(appConfig)) {
    const item = page.locator(`.chainsaw-app-links [data-destination="${link.destination}"]`);
    await expect(item).toContainText(link.label);
    if (link.url) await expect(item).toHaveAttribute("href", link.url);
    else await expect(item).toContainText("Coming soon");
  }
});

test.describe("the app's icon", () => {
  // The Look step writes these into the theme; the template has none, so a stand-in is used.
  const assets = fileURLToPath(new URL("../theme/assets/", import.meta.url));
  const hadOwn = existsSync(assets);
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
    "base64",
  );
  test.beforeAll(async () => {
    if (hadOwn) return;
    await mkdir(assets, { recursive: true });
    for (const name of ["icon.png", "apple-touch-icon.png"]) {
      await writeFile(join(assets, name), pixel);
    }
  });
  test.afterAll(async () => {
    if (!hadOwn) await rm(assets, { recursive: true, force: true });
  });

  test("shows beside the site's name and as the site icon", async ({ page }) => {
    await page.goto("/");
    const logo = page.locator("header .wp-block-site-title a img.chainsaw-logo");
    await expect(logo).toBeVisible();
    await expect
      .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    for (const rel of ["icon", "apple-touch-icon"]) {
      const href = await page.locator(`link[rel="${rel}"]`).getAttribute("href");
      const res = await page.request.get(href ?? "");
      expect(res.status(), rel).toBe(200);
      expect(res.headers()["content-type"], rel).toBe("image/png");
    }
  });
});

test("the download page offers the Mac and Windows builds", async ({ page }) => {
  await page.goto("/download/");
  await expect(page.locator("#mac h2")).toHaveText("Mac");
  await expect(page.locator("#windows h2")).toHaveText("Windows");
  // No release has been published from this machine, so the feeds aren't there yet.
  await expect(page.locator("#mac")).toContainText("Not released yet");
});

test("the footer links to support and the legal pages", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("footer");
  for (const name of ["Support", "Privacy", "Terms"]) {
    await footer.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.goBack();
  }
});
test("a released version shows its installers", async ({ page }) => {
  const downloads = `https://${appConfig.domains.downloads}`;
  await page.route(`${downloads}/updates/mac-direct/latest.json`, (route) =>
    route.fulfill({ json: { version: "1.2.3", platforms: {} } }),
  );
  await page.route(`${downloads}/updates/windows-direct/latest.json`, (route) =>
    route.fulfill({
      json: {
        version: "1.2.3",
        platforms: { "windows-x86_64": { url: `${downloads}/windows/1.2.3/setup.exe` } },
      },
    }),
  );
  await page.goto("/download/");
  const name = appConfig.name.replace(/\s+/g, "-");
  await expect(page.locator("#mac a")).toHaveAttribute(
    "href",
    `${downloads}/mac/1.2.3/${name}_1.2.3_universal.dmg`,
  );
  await expect(page.locator("#mac a")).toHaveText("Download version 1.2.3");
  await expect(page.locator("#windows a")).toHaveAttribute(
    "href",
    `${downloads}/windows/1.2.3/setup.exe`,
  );
});
