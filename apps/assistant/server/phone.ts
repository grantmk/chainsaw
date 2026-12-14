// What the "On your phone" card needs to know about this computer (docs/adr/0044): where Android
// Studio keeps the Android tools and its Java, which phones are plugged in, the development copy's
// own link, and this computer's address on the Wi-Fi.
import type { NetworkInterfaceInfo } from "node:os";
import { posix, win32 } from "node:path";

export interface AndroidTools {
  /** Android Studio is installed (its bundled Java found). */
  studio: boolean;
  /** The Android SDK, downloaded by Studio's first-run setup. */
  sdk: string | null;
  adb: string | null;
  /** Studio's bundled Java, used for the build. */
  javaHome: string | null;
}

export function androidTools(options: {
  platform: NodeJS.Platform;
  homeDir: string;
  env: Record<string, string | undefined>;
  exists: (path: string) => boolean;
}): AndroidTools {
  const { platform, homeDir, env, exists } = options;
  const path = platform === "win32" ? win32 : posix;
  const javas =
    platform === "win32"
      ? [path.join(env.ProgramFiles ?? "C:\\Program Files", "Android", "Android Studio", "jbr")]
      : platform === "darwin"
        ? ["/Applications/Android Studio.app/Contents/jbr/Contents/Home"]
        : ["/snap/android-studio/current/jbr", "/opt/android-studio/jbr"];
  const sdks = [
    env.ANDROID_HOME,
    env.ANDROID_SDK_ROOT,
    platform === "win32"
      ? path.join(env.LOCALAPPDATA ?? path.join(homeDir, "AppData", "Local"), "Android", "Sdk")
      : platform === "darwin"
        ? path.join(homeDir, "Library", "Android", "sdk")
        : path.join(homeDir, "Android", "Sdk"),
  ];
  const studioJava = javas.find((p) => exists(p)) ?? null;
  // Studio elsewhere (a tarball, JetBrains Toolbox): any Java the computer already points to.
  const javaHome = studioJava ?? (env.JAVA_HOME && exists(env.JAVA_HOME) ? env.JAVA_HOME : null);
  const sdk = sdks.find((p): p is string => Boolean(p) && exists(p as string)) ?? null;
  const adbPath = sdk
    ? path.join(sdk, "platform-tools", platform === "win32" ? "adb.exe" : "adb")
    : null;
  return {
    studio: studioJava !== null,
    sdk,
    adb: adbPath && exists(adbPath) ? adbPath : null,
    javaHome,
  };
}

export interface Phone {
  serial: string;
  /** no-permissions: Linux without the udev rule that lets this user reach the phone. */
  state: "device" | "unauthorized" | "offline" | "no-permissions";
  model: string | null;
}

/** `adb devices -l`: one line per phone after the header. */
export function parsePhones(output: string): Phone[] {
  const phones: Phone[] = [];
  for (const line of output.split(/\r?\n/).slice(1)) {
    const match = /^(\S+)\s+(device|unauthorized|offline|no permissions)\b(.*)$/.exec(line.trim());
    if (!match) continue;
    const [, serial = "", said = "", rest = ""] = match;
    const state = said === "no permissions" ? "no-permissions" : (said as Phone["state"]);
    const model = /\bmodel:(\S+)/.exec(rest)?.[1]?.replaceAll("_", " ") ?? null;
    phones.push({ serial, state, model });
  }
  return phones;
}

/** The development copy's link that opens it at a development server (expo-dev-client). */
export function devClientLink(scheme: string, serverUrl: string): string {
  return `${scheme}://expo-development-client/?url=${encodeURIComponent(serverUrl)}`;
}

const VIRTUAL =
  /wsl|hyper-v|vethernet|docker|br-|veth|virtualbox|vmware|vmnet|tailscale|zerotier|utun|wireguard|loopback/i;

/** This computer's address on its own network (home or office Wi-Fi, or wired), or null. */
export function wifiAddress(interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>): string | null {
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    for (const a of addresses ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      const [x = 0, y = 0] = a.address.split(".").map(Number);
      // Private ranges only; 172.16/12 is usually a virtual switch, so it comes last.
      if (x === 192 && y === 168) return a.address;
      if (x === 10) return a.address;
    }
  }
  for (const [name, addresses] of Object.entries(interfaces)) {
    if (VIRTUAL.test(name)) continue;
    const a = (addresses ?? []).find(
      (i) => i.family === "IPv4" && !i.internal && /^172\.(1[6-9]|2\d|3[01])\./.test(i.address),
    );
    if (a) return a.address;
  }
  return null;
}
