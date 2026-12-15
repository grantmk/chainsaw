import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_IMAGES, BRAND_DIR } from "@chainsaw/cli/look";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LookActionResponse, LookStatus, StepStatus } from "../shared/api.ts";
import { startHarness, type Harness } from "./test-helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h?.stop());

async function picture(width: number, height = width): Promise<string> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}"><circle cx="${String(width / 2)}" cy="${String(height / 2)}" r="${String(Math.min(width, height) / 4)}" fill="#ff0000"/></svg>`;
  return (await sharp(Buffer.from(svg)).png().toBuffer()).toString("base64");
}

async function look(): Promise<StepStatus | undefined> {
  const steps = (await h.api("GET", "/api/steps")).json as StepStatus[];
  return steps.find((s) => s.id === "look");
}

describe("Look step", () => {
  it("isn't done until the app has its own picture", async () => {
    expect(await look()).toMatchObject({
      status: "todo",
      reasons: ["Add your app's icon: a square picture every icon is made from."],
    });
    const status = (await h.api("GET", "/api/look")).json as LookStatus;
    expect(status).toEqual({
      brand: { primary: "#4F46E5", background: "#FFFFFF" },
      iconVersion: null,
    });
  });

  it("turns down a picture that won't make good icons, and saves nothing", async () => {
    const res = await h.api("PUT", "/api/look/icon", { base64: await picture(1200, 1024) });
    expect(res.status).toBe(422);
    expect(res.json).toEqual({
      ok: false,
      error: "The picture must be square: this one is 1200 × 1024 pixels.",
    });
    expect((await h.api("GET", "/api/look")).json).toMatchObject({ iconVersion: null });
  });

  it("saves the picture and makes every icon from it", async () => {
    const res = await h.api("PUT", "/api/look/icon", { base64: await picture(1024) });
    expect(res.status).toBe(200);
    const body = res.json as LookActionResponse;
    expect(body.ok && body.look.iconVersion).toBeTruthy();
    expect((await sharp(join(h.root, BRAND_DIR, "icon.png")).metadata()).width).toBe(1024);
    expect((await sharp(join(h.root, APP_IMAGES, "icon.png")).metadata()).width).toBe(1024);
    expect(await look()).toMatchObject({ status: "done" });

    // The preview is the made icon, served from the app's folder.
    const preview = await h.call("GET", "/api/look/preview/icon.png", {
      headers: { cookie: h.cookie },
    });
    expect(preview.status).toBe(200);
    expect(preview.headers["content-type"]).toBe("image/png");
    const escape = await h.call("GET", "/api/look/preview/..%2F..%2Fchainsaw.config.ts", {
      headers: { cookie: h.cookie },
    });
    expect(escape.status).toBe(404);
  }, 60_000);

  it("saves the colours and makes the icons again with the new background", async () => {
    const before = ((await h.api("GET", "/api/look")).json as LookStatus).iconVersion;
    const res = await h.api("PUT", "/api/look/colours", {
      primary: "#112233",
      background: "#FFEECC",
    });
    expect(res.status).toBe(200);
    const body = res.json as LookActionResponse;
    expect(body.ok && body.look.brand).toEqual({ primary: "#112233", background: "#FFEECC" });
    expect(body.ok && body.look.iconVersion).not.toBe(before);
    expect(await readFile(join(h.root, "chainsaw.config.ts"), "utf8")).toMatch(
      /brand: \{\s*primary: "#112233",\s*background: "#FFEECC",?\s*\}/,
    );
    const { data } = await sharp(join(h.root, APP_IMAGES, "icon.png"))
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 3)]).toEqual([0xff, 0xee, 0xcc]);
  }, 60_000);

  it("says what's wrong with a colour", async () => {
    const res = await h.api("PUT", "/api/look/colours", { primary: "blue", background: "#FFFFFF" });
    expect(res.status).toBe(400);
  });
});
