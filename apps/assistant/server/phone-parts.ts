// The Run step's "On your phone" and "Tunnel to this computer" cards (docs/adr/0044): the app's
// development copy built and installed on a plugged-in Android phone, then opened connected to this
// computer over the cable, the same Wi-Fi or the app's own Cloudflare tunnel. The three ways are
// always offered together; the owner picks.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import type { DevTunnel } from "@chainsaw/cli/tunnel";
import type { ActionSpec, CommandStep, PartSpec, Ports, Step } from "./run.ts";
import {
  androidTools,
  devClientLink,
  parsePhones,
  wifiAddress,
  type AndroidTools,
  type Phone,
} from "./phone.ts";

export const PHONE_PART = "phone";
export const TUNNEL_PART = "tunnel";

export interface AppInfo {
  name: string;
  scheme: string;
  /** The app's own domain, or null while it's still the template's placeholder. */
  domain: string | null;
  /** The development copy's Android package (`<androidPackage>.dev`). */
  androidPackage: string;
}

export interface PhoneDeps {
  app: () => Promise<AppInfo>;
  /** Sets up the app's tunnel on Cloudflare (the saved Cloudflare key and the app's domain). */
  devTunnel: () => Promise<DevTunnel>;
  /** The cloudflared program (installed on first use) and any arguments before its own. */
  cloudflared: () => Promise<{ command: string; args: string[] }>;
  /** Restarts a part (the app's dev servers, so they pick up or drop the tunnel's address). */
  restart: (partId: string) => Promise<void>;
  /** Whether a part's long command, started here, is up (the tunnel still connected). */
  running: (partId: string) => boolean;
  /** Runs a program without a shell and returns what it printed. */
  exec?: (file: string, args: string[]) => Promise<string>;
  tools?: () => AndroidTools;
  wifi?: () => string | null;
  platform?: NodeJS.Platform;
  /** The part that runs Metro and the API ("dev"; tests use a stand-in). */
  devPart?: string;
}

/** The dev servers' extra environment while the tunnel is open (read by the dev part's start). */
export interface TunnelState {
  env: () => Record<string, string>;
}

const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    // Short: the page asks every few seconds, and a stuck adb mustn't hold up every card.
    execFile(file, args, { windowsHide: true, timeout: 15_000 }, (error, stdout, stderr) => {
      if (error) {
        const said = `${stderr}\n${stdout}`.trim().split(/\r?\n/)[0] ?? error.message;
        reject(new Error(said || error.message));
      } else resolve(stdout);
    });
  });

const NO_PHONE = "Plug your phone in with a cable first.";

export function phoneParts(deps: PhoneDeps): { parts: PartSpec[]; tunnel: TunnelState } {
  const exec = deps.exec ?? run;
  const platform = deps.platform ?? process.platform;
  const tools =
    deps.tools ??
    (() => androidTools({ platform, homeDir: homedir(), env: process.env, exists: existsSync }));
  const wifi = deps.wifi ?? (() => wifiAddress(networkInterfaces()));
  const devPart = deps.devPart ?? "dev";

  let tunnelUrls: DevTunnel | null = null;
  // The dev servers were (re)started on the tunnel's address and not yet put back.
  let tunnelOn = false;
  const tunnelUp = () => deps.running(TUNNEL_PART);
  const tunnel: TunnelState = {
    // Only Metro hears about the tunnel: the API, the admin and the browser tab stay on this
    // computer (the app on the phone finds dev-api.<domain> from where it was loaded).
    env: () =>
      tunnelOn && tunnelUp() && tunnelUrls ? { EXPO_PACKAGER_PROXY_URL: tunnelUrls.metroUrl } : {},
  };

  // What the phone card last saw; looked at again at most every two seconds.
  interface Seen {
    tools: AndroidTools;
    phones: Phone[];
    installed: boolean;
    app: AppInfo | null;
    at: number;
  }
  let seen: Seen = {
    tools: { studio: false, sdk: null, adb: null, javaHome: null },
    phones: [],
    installed: false,
    app: null,
    at: 0,
  };
  const ready = () => seen.phones.find((p) => p.state === "device") ?? null;
  const devHost = () => (seen.app?.domain ? `https://dev.${seen.app.domain}` : null);
  const canOpen = () => Boolean(seen.tools.adb && ready() && seen.installed);

  /** Opens the development copy on this phone at a server; fails if the phone says it couldn't. */
  const openOn = (serial: string, url: () => string): Step => ({
    label: "Opening the app on your phone",
    run: async () => {
      const adb = seen.tools.adb;
      if (!adb || !seen.app) throw new Error(NO_PHONE);
      const link = devClientLink(seen.app.scheme, url());
      // The phone's shell reads the command line: quoted, so `?` stays part of the link. Naming
      // the package keeps a staging or store copy with the same scheme from answering.
      const said = await exec(adb, [
        "-s",
        serial,
        "shell",
        "am",
        "start",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        `'${link}'`,
        seen.app.androidPackage,
      ]);
      if (/^Error:/m.test(said)) {
        throw new Error(
          "Your phone couldn't open the app: press Install on your Android phone, then try again.",
        );
      }
    },
  });

  const reverse = (serial: string, port: string): Step => ({
    label: `Letting your phone reach this computer's port ${port} over the cable`,
    run: async () => {
      if (!seen.tools.adb) throw new Error(NO_PHONE);
      await exec(seen.tools.adb, ["-s", serial, "reverse", `tcp:${port}`, `tcp:${port}`]);
    },
  });

  /** The phone this button press uses, chosen once when it's pressed. */
  const phoneNow = (): string => {
    const phone = ready();
    if (!phone) throw new Error(NO_PHONE);
    return phone.serial;
  };

  const cableSteps = (env: Ports, serial: string): Step[] => {
    const metro = env.RCT_METRO_PORT ?? "8081";
    return [
      reverse(serial, metro),
      reverse(serial, env.PORT ?? "3000"),
      openOn(serial, () => `http://localhost:${metro}`),
    ];
  };

  const studioInstall: Step[] =
    platform === "win32"
      ? [
          {
            label: "Installing Android Studio (a few minutes; say Yes if Windows asks)",
            command: "winget",
            args: [
              "install",
              "--id",
              "Google.AndroidStudio",
              "-e",
              "--accept-package-agreements",
              "--accept-source-agreements",
            ],
          },
        ]
      : [
          {
            label: "Installing Android Studio (a few minutes)",
            command: "brew",
            args: ["install", "--cask", "android-studio"],
          },
        ];

  const actions: Record<string, ActionSpec> = {
    studio: {
      label: "Install Android Studio",
      primary: true,
      when: "any",
      available: () => !seen.tools.studio && !seen.tools.sdk && platform !== "linux",
      done: "Android Studio is installed. Open it once and press Next until it finishes: that downloads the Android tools.",
      steps: () => studioInstall,
    },
    install: {
      label: "Install on your Android phone",
      primary: true,
      when: "any",
      needs: [devPart],
      available: () => Boolean(seen.tools.sdk && seen.tools.javaHome && ready()),
      done: "The app is on your phone and open, over the cable. Changes show up as the code is saved.",
      steps: (env) => {
        const serial = phoneNow();
        return [
          {
            label: "Building the app for your phone (about ten minutes the first time)",
            command: "pnpm",
            args: [
              "--filter",
              "@chainsaw/app",
              "exec",
              "expo",
              "run:android",
              "--device",
              serial,
              "--no-bundler",
            ],
            env: {
              ANDROID_HOME: seen.tools.sdk ?? "",
              JAVA_HOME: seen.tools.javaHome ?? "",
              APP_VARIANT: "development",
            },
          },
          ...cableSteps(env, serial),
        ];
      },
    },
    cable: {
      label: "Open over the cable",
      when: "any",
      needs: [devPart],
      available: canOpen,
      done: "The app is open on your phone, over the cable.",
      steps: (env) => cableSteps(env, phoneNow()),
    },
    wifi: {
      label: "Open over Wi-Fi",
      when: "any",
      needs: [devPart],
      available: canOpen,
      done: "The app is open on your phone over Wi-Fi. If it can't connect, the Wi-Fi or this computer's firewall is blocking it: use the cable or the tunnel.",
      steps: (env) => [
        openOn(phoneNow(), () => {
          const address = wifi();
          if (!address) {
            throw new Error(
              "This computer isn't on a Wi-Fi or wired network: use the cable or the tunnel.",
            );
          }
          return `http://${address}:${env.RCT_METRO_PORT ?? "8081"}`;
        }),
      ],
    },
    tunnel: {
      label: "Open through the tunnel",
      when: "any",
      // The tunnel, and the dev servers it restarted on its address.
      needs: [TUNNEL_PART, devPart],
      // Without the app on a plugged-in phone, the person opens it on the phone themselves.
      done: () =>
        canOpen()
          ? `The app is open on your phone through ${devHost() ?? "the tunnel"}.`
          : `The tunnel is open: on your phone, open ${seen.app?.name ?? "the app"} (Dev) and choose ${devHost() ?? "the tunnel's address"}.`,
      steps: () => (canOpen() ? [openOn(phoneNow(), () => devHost() ?? "")] : []),
    },
  };

  const phone: PartSpec = {
    id: PHONE_PART,
    kind: "task",
    title: "On your phone",
    description:
      "The app on your own phone. Changes show up on it as the code is saved. Install it once (and again after a change to native code), then open it over the cable, the same Wi-Fi or the tunnel.",
    refresh: async () => {
      if (Date.now() - seen.at < 2000) return;
      const found = tools();
      const app = await deps.app().catch(() => null);
      let phones: Phone[] = [];
      let installed = false;
      if (found.adb) {
        try {
          phones = parsePhones(await exec(found.adb, ["devices", "-l"]));
          const phone = phones.find((p) => p.state === "device");
          if (phone && app) {
            const listed = await exec(found.adb, [
              "-s",
              phone.serial,
              "shell",
              "pm",
              "list",
              "packages",
              app.androidPackage,
            ]);
            installed = listed.split(/\r?\n/).includes(`package:${app.androidPackage}`);
          }
        } catch {
          phones = [];
        }
      }
      seen = { tools: found, phones, installed, app, at: Date.now() };
    },
    hint: () => {
      const { tools: t, phones } = seen;
      if (!t.studio && !t.sdk) {
        return platform === "linux"
          ? "Install Android Studio from developer.android.com/studio, open it once and press Next until it finishes."
          : "Android phones need Android Studio, which builds the app: press Install Android Studio.";
      }
      if (!t.sdk || !t.adb) {
        return "Open Android Studio once and press Next until it finishes: that downloads the Android tools.";
      }
      const phone = ready();
      if (phone) {
        const name = `${phone.model ?? "Your phone"} is plugged in.`;
        return seen.installed ? name : `${name} Press Install on your Android phone first.`;
      }
      if (phones.some((p) => p.state === "unauthorized")) {
        return "Tap Allow on your phone to let this computer reach it.";
      }
      if (phones.some((p) => p.state === "no-permissions")) {
        return "This computer isn't allowed to reach the phone yet: follow developer.android.com/studio/run/device (Linux), then plug it in again.";
      }
      return "Plug your Android phone in with a cable, with USB debugging on: Settings → About phone → tap Build number seven times, then Settings → System → Developer options → USB debugging.";
    },
    actions,
  };

  // The tunnel's command: the token goes in its environment, never on its command line.
  const tunnelEnv: Record<string, string> = {};
  const tunnelRun: CommandStep = {
    label: "Connecting the tunnel",
    command: "",
    args: [],
    env: tunnelEnv,
    long: true,
    waitReady: true,
    ready: /Registered tunnel connection/,
  };
  const backToThisComputer: Step = {
    label: "Restarting the app without the tunnel",
    run: async () => {
      tunnelOn = false;
      await deps.restart(devPart);
    },
  };
  const tunnelPart: PartSpec = {
    id: TUNNEL_PART,
    kind: "service",
    title: "Tunnel to this computer",
    description:
      "Lets your phone reach the app from any network, even mobile data, at your domain's dev address. Free, on your own Cloudflare account.",
    hint: () => {
      if (tunnelOn && !tunnelUp()) {
        return "The tunnel stopped, but the app still sends your phone to it: press Close the tunnel to put it back on this computer, or Open the tunnel again.";
      }
      const host = devHost();
      return host
        ? `Your phone reaches this computer at ${host}.`
        : "Needs your own domain on Cloudflare: save it on the Details step, and your Cloudflare key on the Keys step.";
    },
    actions: {
      start: {
        label: "Open the tunnel",
        when: "start",
        steps: () => [
          {
            label: "Setting up the tunnel on your Cloudflare account",
            run: async () => {
              const made = await deps.devTunnel();
              tunnelUrls = made;
              tunnelEnv.TUNNEL_TOKEN = made.token;
              const program = await deps.cloudflared();
              tunnelRun.command = program.command;
              tunnelRun.args = [...program.args, "tunnel", "--no-autoupdate", "run"];
            },
          },
          tunnelRun,
          {
            label: "Restarting the app so your phone gets the tunnel's address",
            run: async () => {
              tunnelOn = true;
              try {
                await deps.restart(devPart);
              } catch (error) {
                tunnelOn = false;
                throw error;
              }
            },
          },
        ],
      },
      stop: {
        label: "Close the tunnel",
        when: "stop",
        steps: () => [backToThisComputer],
      },
      // The tunnel ended by itself while the app was on its address.
      reset: {
        label: "Close the tunnel",
        when: "any",
        available: () => tunnelOn && !tunnelUp(),
        steps: () => [backToThisComputer],
      },
    },
  };

  return { parts: [phone, tunnelPart], tunnel };
}
