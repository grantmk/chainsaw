import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { frameScreenshot, SCREENSHOT_SIZES, SCREENSHOT_SIZE_NAMES } from "./frame.ts";

const brand = { primary: "#4F46E5", background: "#FFFFFF" };

/** A plain red screen at the given size, standing in for a simulator's screenshot. */
async function screenshot(width: number, height: number): Promise<string> {
  const file = join(await mkdtemp(join(tmpdir(), "frame-")), "shot.png");
  await writeFile(
    file,
    await sharp({ create: { width, height, channels: 3, background: "#ff0000" } })
      .png()
      .toBuffer(),
  );
  return file;
}

async function at(png: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [...data.subarray(i, i + 3)];
}

describe("frameScreenshot", () => {
  for (const name of SCREENSHOT_SIZE_NAMES) {
    it(`makes a ${name} screenshot at the store's exact size, framed on the brand colour`, async () => {
      const size = SCREENSHOT_SIZES[name];
      const png = await frameScreenshot({
        screenshot: await screenshot(size.width, size.height),
        size: name,
        brand,
        caption: "Notes that sync everywhere",
      });
      const meta = await sharp(png).metadata();
      expect([meta.width, meta.height]).toEqual([size.width, size.height]);
      // The corner is the brand colour; the middle is the screenshot, inside the frame.
      expect(await at(png, 2, size.height - 3)).toEqual([0x4f, 0x46, 0xe5]);
      expect(await at(png, size.width / 2, Math.round(size.height * 0.6))).toEqual([255, 0, 0]);
    }, 60_000);
  }

  it("says which colours a device comes in", async () => {
    await expect(
      frameScreenshot({
        screenshot: await screenshot(1320, 2868),
        size: "app-store-iphone",
        brand,
        color: "plaid",
      }),
    ).rejects.toThrow("iPhone 18 Pro comes in black, silver, glacier");
  });
});
