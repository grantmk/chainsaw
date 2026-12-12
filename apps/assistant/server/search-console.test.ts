import { readFileSync } from "node:fs";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PartStatus, RunResponse, SearchConsoleStatus } from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

const key = {
  type: "service_account",
  project_id: "my-project",
  client_email: "reader@my-project.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n",
};

/** What the fake Google answers to sites.list. */
let sites: unknown = { siteEntry: [] };
let sitesStatus = 200;

let h: Harness;
beforeAll(async () => {
  h = await startHarness({
    searchConsole: {
      token: () => Promise.resolve("token"),
      fetch: () =>
        Promise.resolve(
          new Response(JSON.stringify(sites), {
            status: sitesStatus,
            headers: { "content-type": "application/json" },
          }),
        ),
    },
  });
});
afterAll(async () => h?.stop());

const status = async (check = false) =>
  (await h.api("GET", `/api/search-console${check ? "?check=1" : ""}`)).json as SearchConsoleStatus;

const searchPart = async () =>
  ((await h.api("GET", "/api/run")).json as RunResponse).parts.find(
    (p) => p.id === "search",
  ) as PartStatus;

describe("Search terms step", () => {
  it("offers no Get search terms button without a key (the search part is unavailable)", async () => {
    expect((await status()).key).toBeNull();
    const part = await searchPart();
    expect(part.actions.map((a) => a.id)).not.toContain("d90");
  });

  it("rejects an OAuth client file in plain words", async () => {
    const { status: code, json } = await h.api("PUT", "/api/search-console/key", {
      contents: JSON.stringify({ installed: { client_id: "x", client_secret: "SECRET-x" } }),
    });
    expect(code).toBe(400);
    expect((json as { error: string }).error).toMatch(/sign-in \(OAuth\) file/);
    expect(JSON.stringify(json)).not.toContain("SECRET-x");
  });

  it("rejects a file over 20 KB", async () => {
    const { status: code } = await h.api("PUT", "/api/search-console/key", {
      contents: "x".repeat(20_001),
    });
    expect(code).toBe(400);
  });

  it("saves a valid key and returns only email and project", async () => {
    const { status: code, json } = await h.api("PUT", "/api/search-console/key", {
      contents: JSON.stringify(key),
    });
    expect(code).toBe(200);
    expect(json).toEqual({ email: key.client_email, projectId: "my-project" });
    const file = join(h.root, ".chainsaw", "secrets", "search-console-key.json");
    if (process.platform !== "win32") expect((await stat(file)).mode & 0o777).toBe(0o600);
    const now = await status();
    expect(JSON.stringify(now)).not.toContain("PRIVATE KEY");
    expect(now.key).toEqual({ email: key.client_email, projectId: "my-project" });
    expect((await searchPart()).actions.map((a) => a.id)).toContain("d90");
  });

  it("check maps no-access to the users page link, with the email", async () => {
    sites = { siteEntry: [] };
    const now = await status(true);
    expect(now.property).toBeNull();
    expect(now.problem).toMatchObject({
      code: "no-access",
      linkLabel: "Open Search Console's users page",
    });
    expect(now.problem?.message).toContain(key.client_email);
    expect(now.problem?.link).toBe(now.usersPage);
  });

  it("check maps a turned-off API to its enable link", async () => {
    sitesStatus = 403;
    sites = {
      error: { code: 403, status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] },
    };
    const now = await status(true);
    expect(now.problem).toMatchObject({
      code: "api-disabled",
      linkLabel: "Turn on the Search Console API",
    });
    expect(now.problem?.link).toContain("project=my-project");
    sitesStatus = 200;
  });

  it("check picks the sc-domain property", async () => {
    sites = {
      siteEntry: [
        { siteUrl: "https://example.com/", permissionLevel: "siteFullUser" },
        { siteUrl: "sc-domain:example.com", permissionLevel: "siteRestrictedUser" },
      ],
    };
    const now = await status(true);
    expect(now.problem).toBeNull();
    expect(now.property).toBe("sc-domain:example.com");
    expect(now.usersPage).toContain("resource_id=sc-domain%3Aexample.com");
    // Remembered without asking Google again.
    expect((await status()).property).toBe("sc-domain:example.com");
  });

  it("returns the saved report", async () => {
    const fixture = fileURLToPath(new URL("./fixtures/search-terms.json", import.meta.url));
    await mkdir(join(h.root, ".chainsaw"), { recursive: true });
    await writeFile(join(h.root, ".chainsaw", "search-terms.json"), readFileSync(fixture));
    expect((await status()).report?.ideas[0]?.lead).toBe("envelope budgeting");
  });

  it("refuses an upload that isn't a Search Console export", async () => {
    const { status: code, json } = await h.api("PUT", "/api/search-console/export", {
      name: "notes.csv",
      base64: Buffer.from("hello").toString("base64"),
    });
    expect(code).toBe(400);
    expect((json as { error: string }).error).toMatch(/isn't a Search Console export/);
  });

  it("accepts an export and starts reading it", async () => {
    const zip = readFileSync(
      fileURLToPath(
        new URL("../../../tools/chainsaw/src/search-console/fixtures/export.zip", import.meta.url),
      ),
    );
    const { status: code } = await h.api("PUT", "/api/search-console/export", {
      name: "export.zip",
      base64: zip.toString("base64"),
    });
    expect(code).toBe(202);
    expect((await stat(join(h.root, ".chainsaw", "search-console-export.zip"))).size).toBe(
      zip.length,
    );
    // Let the background run finish (here it fails: the temp folder isn't a project).
    await expect
      .poll(async () => (await searchPart()).state, { timeout: 20_000 })
      .not.toBe("working");
  });

  it("forgets the key", async () => {
    expect((await h.api("DELETE", "/api/search-console/key")).status).toBe(204);
    const now = await status();
    expect(now.key).toBeNull();
    expect(now.property).toBeNull();
  });
});
