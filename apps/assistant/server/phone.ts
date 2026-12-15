// What the "On your phone" card needs to know about this computer (docs/adr/0044): where Android
// Studio keeps the Android tools and its Java, which phones are plugged in, the development copy's
// own link, and this computer's address on the Wi-Fi.
import type { NetworkInterfaceInfo } from "node:os";
import { posix, win32 } from "node:path";
import type { CommandStep } from "./run.ts";

/**
 * The CMake the Windows build asks for: the Android plugin's default (3.22.1) ships a Ninja
 * without long-path support, and pnpm's store paths are long, so the native build fails with
 * "build.ninja still dirty after 100 tries". 3.31.6 ships Ninja 1.12.1. Gradle doesn't fetch a
 * CMake other than its default, so the Install button gets it once through Google's sdkmanager.
 */
export const WINDOWS_CMAKE = "3.31.6";
/** Google's Android command-line tools (they hold sdkmanager), pinned; Studio's setup skips them. */
export const CMDLINE_TOOLS_ZIP =
  "https://dl.google.com/android/repository/commandlinetools-win-17093898_latest.zip";

export interface AndroidTools {
  /** Android Studio is installed (its bundled Java found). */
  studio: boolean;
  /** The Android SDK, downloaded by Studio's first-run setup. */
  sdk: string | null;
  adb: string | null;
  /** Studio's bundled Java, used for the build. */
  javaHome: string | null;
  /** Google's sdkmanager, from the Android command-line tools. */
  sdkmanager: string | null;
  /** The CMake the build asks for is there (only Windows asks for one Gradle won't fetch). */
  cmake: boolean;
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
  const sdkmanager = sdk
    ? path.join(
        sdk,
        "cmdline-tools",
        "latest",
        "bin",
        platform === "win32" ? "sdkmanager.bat" : "sdkmanager",
      )
    : null;
  return {
    studio: studioJava !== null,
    sdk,
    adb: adbPath && exists(adbPath) ? adbPath : null,
    javaHome,
    sdkmanager: sdkmanager && exists(sdkmanager) ? sdkmanager : null,
    cmake: platform !== "win32" || Boolean(sdk && exists(path.join(sdk, "cmake", WINDOWS_CMAKE))),
  };
}

/** Windows, before the first build: the command-line tools if missing, then the CMake it asks for. */
export function cmakeSteps(tools: AndroidTools, platform: NodeJS.Platform): CommandStep[] {
  if (platform !== "win32" || tools.cmake || !tools.sdk) return [];
  const into = win32.join(tools.sdk, "cmdline-tools", "latest");
  const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;
  const steps: CommandStep[] = [];
  if (!tools.sdkmanager) {
    steps.push({
      label: "Getting Android's command-line tools (once)",
      command: "powershell",
      args: [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        // Windows' own curl and tar: PowerShell's download crawls behind its progress bar, and its
        // Expand-Archive breaks when started from PowerShell 7 (the wrong module loads).
        [
          "$ErrorActionPreference = 'Stop'",
          "$t = Join-Path $env:TEMP ('android-tools-' + [guid]::NewGuid())",
          "New-Item -ItemType Directory $t | Out-Null",
          `try { ${[
            "$zip = Join-Path $t 'tools.zip'",
            `curl.exe -fsSL --retry 3 -o $zip ${literal(CMDLINE_TOOLS_ZIP)}`,
            "if ($LASTEXITCODE) { throw 'The download from Google failed.' }",
            "tar.exe -xf $zip -C $t",
            "if ($LASTEXITCODE) { throw 'The download from Google could not be unpacked.' }",
            `New-Item -ItemType Directory -Force ${literal(win32.dirname(into))} | Out-Null`,
            `Move-Item (Join-Path $t 'cmdline-tools') ${literal(into)}`,
          ].join("; ")} } finally { Remove-Item -Recurse -Force $t -ErrorAction SilentlyContinue }`,
        ].join("; "),
      ],
    });
  }
  steps.push({
    label: `Getting CMake ${WINDOWS_CMAKE} for the Windows build (once)`,
    command: tools.sdkmanager ?? win32.join(into, "bin", "sdkmanager.bat"),
    args: ["--install", `cmake;${WINDOWS_CMAKE}`],
    env: { JAVA_HOME: tools.javaHome ?? "" },
  });
  return steps;
}

/**
 * The environment `expo run:android` builds in. On Windows it asks for WINDOWS_CMAKE: Expo reads
 * `android.cmakeVersion` as a Gradle property, and Gradle takes properties from
 * ORG_GRADLE_PROJECT_* variables.
 */
export function installEnv(tools: AndroidTools, platform: NodeJS.Platform): Record<string, string> {
  return {
    ANDROID_HOME: tools.sdk ?? "",
    JAVA_HOME: tools.javaHome ?? "",
    APP_VARIANT: "development",
    ...(platform === "win32" ? { "ORG_GRADLE_PROJECT_android.cmakeVersion": WINDOWS_CMAKE } : {}),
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
