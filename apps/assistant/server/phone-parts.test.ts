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
  sdkmanager: null,
  cmake: true,
};
const ADB = "/sdk/platform-tools/adb";
const PIXEL = "List of devices attached\nR5CT1 device usb:1-1 model:Pixel_8 transport_id:3\n";
const PKG = "com.example.myapp.dev";

let runner: Runner | undefined;
afterEach(async () => {
  await runner?.close();
});

function make(
  options: {
    tools?: AndroidTools;
    devices?: string;
    platform?: NodeJS.Platform;
    installed?: boolean;
    /** What `am start` prints. */
    started?: string;
    /** The pretend cloudflared's mode ("tunnel" stays up; "dies" ends after a moment). */
    tunnelMode?: string;
    failRestart?: boolean;
  } = {},
) {
  const calls: string[][] = [];
  const restarts: string[] = [];
  let devices = options.devices ?? PIXEL;
  let r: Runner | null = null;
  const deps: PhoneDeps = {
    app: () =>
      Promise.resolve({
        name: "My App",
        scheme: "myapp",
        domain: "example.com",
        androidPackage: PKG,
      }),
    devTunnel: () =>
      Promise.resolve({
        token: "secret-run-token",
        metroUrl: "https://dev.example.com",
        apiUrl: "https://dev-api.example.com",
      }),
    cloudflared: () =>
      Promise.resolve({
        command: process.execPath,
        args: [fixture, options.tunnelMode ?? "tunnel"],
      }),
    restart: (id) => {
      restarts.push(id);
      return options.failRestart
        ? Promise.reject(new Error("App, server and admin was started outside the Assistant."))
        : Promise.resolve();
    },
    running: (id) => r?.running(id) ?? false,
    exec: (file, args) => {
      calls.push([file, ...args]);
      if (args[0] === "devices") return Promise.resolve(devices);
      if (args.includes("pm")) {
        return Promise.resolve(options.installed === false ? "" : `package:${PKG}\n`);
      }
      if (args.includes("am")) {
        return Promise.resolve(
          options.started ?? "Starting: Intent { act=android.intent.action.VIEW }",
        );
      }
      return Promise.resolve("");
    },
    tools: () => options.tools ?? READY,
    wifi: () => "192.168.3.225",
    platform: options.platform ?? "win32",
    devPart: "server",
  };
  const built = phoneParts(deps);
  const server = fakeParts(PORT).filter((p) => p.id === "server");
  r = new Runner(mkdtempSync(join(tmpdir(), "phone-")), [...server, ...built.parts], {
    RCT_METRO_PORT: "8181",
    PORT: "3100",
  });
  runner = r;
  return {
    r,
    calls,
    restarts,
    tunnel: built.tunnel,
    adbCalls: () => calls.filter((c) => c[1] !== "devices" && !c.includes("pm")),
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
const finished = (p: PartStatus) => p.state === "done" || p.state === "failed";
const link = (url: string) => `'myapp://expo-development-client/?url=${encodeURIComponent(url)}'`;

test("with the app on a plugged-in phone, install and all three ways to open it are offered together", async () => {
  const { r } = make();
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["install", "cable", "wifi", "tunnel"]);
  expect(phone.hint).toBe("Pixel 8 is plugged in.");
});

test("before the app is on the phone, only install and the tunnel are offered", async () => {
  const { r } = make({ installed: false });
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["install", "tunnel"]);
  expect(phone.hint).toBe("Pixel 8 is plugged in. Press Install on your Android phone first.");
});

test("without Android Studio, the card offers to install it, and the tunnel is still there", async () => {
  const none = {
    studio: false,
    sdk: null,
    adb: null,
    javaHome: null,
    sdkmanager: null,
    cmake: true,
  };
  const { r } = make({ tools: none });
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["studio", "tunnel"]);
  expect(phone.hint).toMatch(/press Install Android Studio/);
});

test("Studio installed but not set up yet says to finish its first run", async () => {
  const { r } = make({
    tools: { studio: true, sdk: null, adb: null, javaHome: "/jbr", sdkmanager: null, cmake: true },
  });
  expect((await until(r, "phone", () => true)).hint).toMatch(/Open Android Studio once/);
});

test("a phone waiting for Allow says to tap Allow", async () => {
  const { r } = make({ devices: "List of devices attached\nR5CT1 unauthorized usb:1-1\n" });
  const phone = await until(r, "phone", () => true);
  expect(phone.hint).toBe("Tap Allow on your phone to let this computer reach it.");
  expect(ids(phone)).toEqual(["tunnel"]);
});

test("over the cable: both ports forwarded, then the development copy opened at localhost", async () => {
  const { r, adbCalls } = make();
  await until(r, "phone", () => true);
  await r.act("phone", "cable");
  const done = await until(r, "phone", finished);
  expect(done.error).toBeNull();
  expect(done.notice).toBe("The app is open on your phone, over the cable.");
  expect(adbCalls()).toEqual([
    [ADB, "-s", "R5CT1", "reverse", "tcp:8181", "tcp:8181"],
    [ADB, "-s", "R5CT1", "reverse", "tcp:3100", "tcp:3100"],
    [
      ADB,
      "-s",
      "R5CT1",
      "shell",
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      link("http://localhost:8181"),
      PKG,
    ],
  ]);
});

test("when the phone can't open the app, the button says so instead of claiming it worked", async () => {
  const { r } = make({
    started: "Starting: Intent { ... }\nError: Activity not started, unable to resolve Intent",
  });
  await until(r, "phone", () => true);
  await r.act("phone", "cable");
  const failed = await until(r, "phone", finished);
  expect(failed.error).toBe(
    "Your phone couldn't open the app: press Install on your Android phone, then try again.",
  );
});

test("over Wi-Fi: the app opened at this computer's address", async () => {
  const { r, adbCalls } = make();
  await until(r, "phone", () => true);
  await r.act("phone", "wifi");
  await until(r, "phone", (p) => p.state === "done");
  expect(adbCalls().at(-1)?.at(-2)).toBe(link("http://192.168.3.225:8181"));
});

test("through the tunnel: it connects, then the dev servers restart on its address, and closing it undoes that", async () => {
  const { r, adbCalls, restarts, tunnel } = make();
  await until(r, "phone", () => true);
  await r.act("phone", "tunnel");
  const done = await until(r, "phone", finished);
  expect(done.notice).toBe("The app is open on your phone through https://dev.example.com.");
  expect(adbCalls().at(-1)?.at(-2)).toBe(link("https://dev.example.com"));
  const open = await until(r, "tunnel", (p) => p.state === "running");
  expect(open.hint).toBe("Your phone reaches this computer at https://dev.example.com.");
  // The token reached cloudflared through its environment, and nowhere on the page.
  expect(open.log).toContain("token given");
  expect(JSON.stringify(await r.statuses())).not.toContain("secret-run-token");
  expect(restarts).toEqual(["server"]);
  // Only Metro hears about the tunnel: the API, the admin and the browser tab stay local.
  expect(tunnel.env()).toEqual({ EXPO_PACKAGER_PROXY_URL: "https://dev.example.com" });

  await r.act("tunnel", "stop");
  await until(r, "tunnel", (p) => p.state === "stopped");
  expect(restarts).toEqual(["server", "server"]);
  expect(tunnel.env()).toEqual({});
});

test("a tunnel that stops by itself stops sending the app there, and offers to put it back", async () => {
  const { r, restarts, tunnel } = make({ tunnelMode: "dies" });
  await r.act("tunnel", "start");
  await until(r, "tunnel", (p) => p.state === "running");
  expect(tunnel.env()).toEqual({ EXPO_PACKAGER_PROXY_URL: "https://dev.example.com" });
  const dead = await until(r, "tunnel", (p) => p.state !== "running");
  expect(tunnel.env()).toEqual({});
  expect(dead.hint).toMatch(/The tunnel stopped/);
  expect(ids(dead)).toEqual(["start", "reset"]);
  await r.act("tunnel", "reset");
  await until(r, "tunnel", (p) => !p.actions.some((a) => a.id === "reset"));
  expect(restarts).toEqual(["server", "server"]);
});

test("when the app can't restart on the tunnel, the tunnel card says why", async () => {
  const { r, tunnel } = make({ failRestart: true });
  await r.act("tunnel", "start");
  const said = await until(r, "tunnel", (p) => p.error !== null);
  expect(said.error).toMatch(/started outside the Assistant/);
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
  // Started all the way: connected, and the dev servers restarted on its address.
  await until(r, "tunnel", (p) => p.state === "running" && p.actions.length > 0);
  await r.close();
  expect((await until(r, "tunnel", () => true)).state).toBe("stopped");
});

test("Linux has no installer button: the card links Android Studio's page", async () => {
  const none = {
    studio: false,
    sdk: null,
    adb: null,
    javaHome: null,
    sdkmanager: null,
    cmake: true,
  };
  const { r } = make({ tools: none, platform: "linux" });
  const phone = await until(r, "phone", () => true);
  expect(ids(phone)).toEqual(["tunnel"]);
  expect(phone.hint).toMatch(/developer\.android\.com\/studio/);
});
