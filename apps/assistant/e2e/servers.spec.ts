import { expect, test } from "@playwright/test";
import { E2E_PORT, E2E_TOKEN } from "./constants.ts";

const HETZNER_TOKEN = "good-hetzner-e2e-TOKEN";
const origin = `http://127.0.0.1:${String(E2E_PORT)}`;
// Hetzner names its types in capitals (CX33); the stand-in does the same.
const suggested = process.arch === "arm64" ? "CAX21" : "CX33";

test("Servers: pick a place and size from Hetzner's live price list and save it", async ({
  page,
}) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  // The Keys step's own test covers these screens: here they're set up directly.
  const put = (path: string, data: unknown) =>
    page.request.put(path, { data, headers: { origin } }).then((r) => {
      expect(r.status(), path).toBe(200);
      return r;
    });
  // This computer's key: made here, or already made by the Keys test (the specs share a server).
  await page.request.post("/api/keys/lock", { headers: { origin } });
  await put("/api/keys/lock/recovery-saved", {});
  await put("/api/keys/hetzner", { values: { HCLOUD_TOKEN: HETZNER_TOKEN } });
  const config = (await (await page.request.get("/api/config")).json()) as {
    config: Record<string, unknown> & { domains: Record<string, string> };
  };
  const c = config.config;
  await put("/api/config/details", {
    ...Object.fromEntries(
      [
        "name",
        "description",
        "destinations",
        "slug",
        "scheme",
        "bundleId",
        "androidPackage",
        "windowsIdentity",
      ].map((k) => [k, c[k]]),
    ),
    domains: Object.fromEntries(
      Object.entries(c.domains).map(([k, v]) => [k, v.replace("example.com", "acme.app")]),
    ),
    emailFrom: "My App <hello@acme.app>",
  });

  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Servers/ })
    .click();
  await expect(page.getByRole("heading", { name: "Servers" })).toBeVisible();
  await expect(page.getByTestId("not-done")).toContainText(
    "Choose where your server runs and how big it is.",
  );

  const providers = page.getByRole("group", { name: "Provider" });
  await expect(providers.getByRole("button", { name: "Hetzner" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(providers.getByRole("button", { name: /DigitalOcean/ })).toBeDisabled();
  await expect(page.getByRole("link", { name: "Hetzner prices" })).toHaveAttribute(
    "href",
    "https://www.hetzner.com/cloud",
  );

  // The suggestion: Europe (the template's PostHog region), this computer's architecture.
  await expect(page.getByRole("combobox", { name: "Location" })).toContainText(
    "Falkenstein, DE · Europe",
  );
  await expect(page.getByRole("radio", { name: suggested })).toBeChecked();
  await expect(page.getByTestId("servers-summary")).toContainText(
    "One server in Falkenstein, DE: about",
  );
  await expect(page.getByTestId("servers-summary")).toContainText(
    "It'll be called server.acme.app",
  );

  // A separate staging server adds its own table and name.
  await page.getByLabel("A separate server for staging").click();
  await expect(page.getByRole("group", { name: "Staging server" })).toBeVisible();
  await expect(page.getByTestId("servers-summary")).toContainText(
    "staging-server.acme.app (staging)",
  );
  await page.getByLabel("A separate server for staging").click();

  // Another place offers other sizes: the Arm server is sold out in Nuremberg.
  await page.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: /Nuremberg/ }).click();
  await expect(page.getByRole("radio", { name: "CAX21" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Location" }).click();
  await page.getByRole("option", { name: /Falkenstein/ }).click();

  await page.getByRole("button", { name: "Save choice" }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByTestId("not-done")).toHaveCount(0);
  await expect(
    page
      .getByRole("navigation", { name: "Steps" })
      .getByRole("button", { name: /Servers/ })
      .getByLabel("done"),
  ).toBeVisible();

  await expect(page.locator("body")).not.toContainText(HETZNER_TOKEN);

  // A new domain: the step asks to save again, and the choice no longer shows as saved.
  await put("/api/config/details", {
    ...Object.fromEntries(
      [
        "name",
        "description",
        "destinations",
        "slug",
        "scheme",
        "bundleId",
        "androidPackage",
        "windowsIdentity",
      ].map((k) => [k, c[k]]),
    ),
    domains: Object.fromEntries(
      Object.entries(c.domains).map(([k, v]) => [
        k,
        v.replace(/example\.com|acme\.app/, "budgetly.io"),
      ]),
    ),
    emailFrom: "My App <hello@budgetly.io>",
  });
  await page.reload();
  await expect(page.getByTestId("not-done")).toContainText("press Save on this step again");
  await expect(page.getByTestId("servers-summary")).toContainText("server.budgetly.io");
  await expect(page.getByText("Saved", { exact: true })).toHaveCount(0);
});

test("Provision: sets up what's free, asks before buying the server, then finishes", async ({
  page,
}) => {
  await page.goto(`/?token=${E2E_TOKEN}`);
  const put = (path: string, data: unknown) =>
    page.request.put(path, { data, headers: { origin } }).then((r) => {
      expect(r.status(), path).toBe(200);
      return r;
    });
  // After the Servers test: this computer's key and the Hetzner key are saved, the domain is
  // budgetly.io. Save the Cloudflare key, and the server again for the new domain.
  await put("/api/keys/cloudflare", {
    values: { CLOUDFLARE_ACCOUNT_ID: "acc-e2e", CLOUDFLARE_API_TOKEN: "good-cloudflare-e2e-TOKEN" },
  });
  await put("/api/servers", {
    provider: "hetzner",
    location: "fsn1",
    production: "cx33",
    staging: null,
  });

  await page
    .getByRole("navigation", { name: "Steps" })
    .getByRole("button", { name: /Provision/ })
    .click();
  await expect(page.getByRole("heading", { name: "Provision" })).toBeVisible();
  await expect(page.getByTestId("not-done")).toContainText("Press Check");

  await page.getByRole("button", { name: "Set up" }).click();
  const approval = page.getByTestId("provision-approval");
  await expect(approval).toContainText(
    "Buy a Hetzner CX33 server in Falkenstein, DE for staging and production, at €7.10 a month?",
  );
  await expect(page.getByTestId("provision-domain")).toContainText("Waiting on you");
  await expect(page.getByTestId("provision-domain")).toContainText(
    "change its nameservers to ada.ns.cloudflare.com and bob.ns.cloudflare.com",
  );
  await expect(page.getByTestId("provision-firewall")).toContainText("Done");
  await expect(page.getByTestId("provision-changed")).toContainText("made the deploy key");

  await approval.getByRole("button", { name: "Yes, go ahead" }).click();
  await expect(page.getByText("Everything here is set up.")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("provision-dns")).toContainText(
    "server.budgetly.io point at your servers.",
  );
  await expect(page.getByTestId("provision-ready-production")).toContainText("Docker 29.1.3");
  await expect(
    page
      .getByRole("navigation", { name: "Steps" })
      .getByRole("button", { name: /Provision/ })
      .getByLabel("done"),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText("good-cloudflare-e2e-TOKEN");
  await expect(page.locator("body")).not.toContainText("PRIVATE KEY");
});
