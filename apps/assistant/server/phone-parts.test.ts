import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import type { PartStatus } from "../shared/api.ts";
import type { AndroidTools } from "./phone.ts";
import { phoneParts, type PhoneDeps } from "./phone-parts.ts";
import { Runner } from "./run.ts";
import { fakeParts } from "./test-parts.ts";

const PORT = 4932;
const fixture = fileURLToPath(new URL("fixtures/fake-part.ts", import.meta.url));
const READY: AndroidTools = {
  studio: true,
  sdk: "/sdk",
  adb: "/sdk/platform-tools/adb",
  javaHome: "/studio/jbr",
};
const PIXEL = "List of devices attached\nR5CT1 device usb:1-1 model:Pixel_8 transport_id:3\n";

let runner: Runner | undefined;
afterEach(async () => {
  await runner?.close();
});

function make(
  options: { tools?: AndroidTools; devices?: string; platform?: NodeJS.Platform } = {},
) {
  const calls: string[][] = [];
  const restarts: string[] = [];
  let devices = options.devices ?? PIXEL;
  const deps: PhoneDeps = {
    app: () => Promise.resolve({ name: "My App", scheme: "myapp", domain: "example.com" }),
    devTunnel: () =>
      Promise.resolve({
        token: "secret-run-token",
        metroUrl: "https://dev.example.com",
        apiUrl: "https://dev-api.example.com",
      }),
    cloudflared: () => Promise.resolve({ command: process.execPath, args: [fixture, "tunnel"] }),
    restart: (id) => {
      restarts.push(id);
      return Promise.resolve();
    },
    exec: (file, args) => {
      calls.push([file, ...args]);
      return Promise.resolve(args[0] === "devices" ? devices : "");
    },
    tools: () => options.tools ?? READY,
    wifi: () => "192.168.3.225",
    platform: options.platform ?? "win32",
    devPart: "server",
  };
  const built = phoneParts(deps);
  const server = fakeParts(PORT).filter((p) => p.id === "server");
  const r = new Runner(mkdtempSync(join(tmpdir(), "phone-")), [...server, ...built.parts], {
    RCT_METRO_PORT: "8181",
    PORT: "3100",
  });
  runner = r;
  return {
    r,
    calls,
    restarts,
    tunnel: built.tunnel,
    unplug: () => {
      devices = "List of devices attached\n";
    },
  };
}

async function until(r: Runner, id: string, ok: (p: PartStatus) => boolean): Promise<PartStatus> {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const part = (await r.statuses()).find((p) => p.id === id);
    if (part && ok(part)) return part;
    if (Date.now() > deadline) throw new Error(`${id} stuck: ${JSON.stringify(part)}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
const ids = (p: PartStatus) => p.actions.map((a) => a.id);

test("with a phone plugged in, install and all three ways to open it are offered together", async () => {
  const { r } = make();
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["install", "cable", "wifi", "tunnel"]);
  expect(phone.hint).toBe("Pixel 8 is plugged in.");
});

test("without Android Studio, the card offers to install it, and the tunnel is still there", async () => {
  const none = { studio: false, sdk: null, adb: null, javaHome: null };
  const { r } = make({ tools: none });
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["studio", "tunnel"]);
  expect(phone.hint).toMatch(/press Install Android Studio/);
});

test("Studio installed but not set up yet says to finish its first run", async () => {
  const { r } = make({ tools: { studio: true, sdk: null, adb: null, javaHome: "/jbr" } });
  expect((await until(r, "phone", () => true)).hint).toMatch(/Open Android Studio once/);
});

test("a phone waiting for Allow says to tap Allow", async () => {
  const { r } = make({ devices: "List of devices attached\nR5CT1 unauthorized usb:1-1\n" });
  const phone = await until(r, "phone", () => true);
  expect(phone.hint).toBe("Tap Allow on your phone to let this computer reach it.");
  expect(ids(phone)).toEqual(["tunnel"]);
});

test("over the cable: both ports forwarded, then the app opened at localhost", async () => {
  const { r, calls } = make();
  await until(r, "phone", () => true);
  await r.act("phone", "cable");
  const done = await until(r, "phone", (p) => p.state === "done" || p.state === "failed");
  expect(done.error).toBeNull();
  expect(done.notice).toBe("The app is open on your phone, over the cable.");
  const adb = calls.filter((c) => c[1] !== "devices");
  expect(adb).toEqual([
    ["/sdk/platform-tools/adb", "-s", "R5CT1", "reverse", "tcp:8181", "tcp:8181"],
    ["/sdk/platform-tools/adb", "-s", "R5CT1", "reverse", "tcp:3100", "tcp:3100"],
    [
      "/sdk/platform-tools/adb",
      "-s",
      "R5CT1",
      "shell",
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      "'myapp://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8181'",
    ],
  ]);
});

test("over Wi-Fi: the app opened at this computer's address", async () => {
  const { r, calls } = make();
  await until(r, "phone", () => true);
  await r.act("phone", "wifi");
  await until(r, "phone", (p) => p.state === "done");
  expect(
    calls
      .filter((c) => c[1] !== "devices")
      .at(-1)
      ?.at(-1),
  ).toBe("'myapp://expo-development-client/?url=http%3A%2F%2F192.168.3.225%3A8181'");
});

test("through the tunnel: it opens, the dev servers restart with its addresses, and closing it undoes that", async () => {
  const { r, calls, restarts, tunnel } = make();
  await until(r, "phone", () => true);
  await r.act("phone", "tunnel");
  const done = await until(r, "phone", (p) => p.state === "done" || p.state === "failed");
  expect(done.notice).toBe("The app is open on your phone through https://dev.example.com.");
  expect(
    calls
      .filter((c) => c[1] !== "devices")
      .at(-1)
      ?.at(-1),
  ).toBe("'myapp://expo-development-client/?url=https%3A%2F%2Fdev.example.com'");
  const open = await until(r, "tunnel", (p) => p.state === "running");
  expect(open.hint).toBe("Your phone reaches this computer at https://dev.example.com.");
  // The token reached cloudflared through its environment, and nowhere on the page.
  expect(open.log).toContain("token given");
  expect(JSON.stringify(await r.statuses())).not.toContain("secret-run-token");
  expect(restarts).toEqual(["server"]);
  expect(tunnel.env()).toEqual({
    EXPO_PACKAGER_PROXY_URL: "https://dev.example.com",
    API_URL: "https://dev-api.example.com",
  });

  await r.act("tunnel", "stop");
  await until(r, "tunnel", (p) => p.state === "stopped");
  expect(restarts).toEqual(["server", "server"]);
  expect(tunnel.env()).toEqual({});
});

test("the tunnel without a phone plugged in says how to open the app on the phone", async () => {
  const { r, unplug } = make();
  unplug();
  await until(r, "phone", () => true);
  await r.act("phone", "tunnel");
  const done = await until(r, "phone", (p) => p.state === "done");
  expect(done.notice).toBe(
    "The tunnel is open: on your phone, open My App (Dev) and choose https://dev.example.com.",
  );
});

test("closing the Assistant closes the tunnel", async () => {
  const { r } = make();
  await r.act("tunnel", "start");
  await until(r, "tunnel", (p) => p.state === "running");
  await r.close();
  expect((await until(r, "tunnel", () => true)).state).toBe("stopped");
});

test("Linux has no installer button: the card links Android Studio's page", async () => {
  const none = { studio: false, sdk: null, adb: null, javaHome: null };
  const { r } = make({ tools: none, platform: "linux" });
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["tunnel"]);
  expect(phone.hint).toMatch(/developer\.android\.com\/studio/);
});
