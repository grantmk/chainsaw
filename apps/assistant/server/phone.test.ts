import { execFileSync } from "node:child_process";
import type { NetworkInterfaceInfo } from "node:os";
import { expect, test } from "vitest";
import {
  androidTools,
  cmakeSteps,
  devClientLink,
  installEnv,
  parsePhones,
  wifiAddress,
} from "./phone.ts";

/** Paths with forward slashes, so Windows and POSIX results compare the same way. */
const slashes = <T extends object>(value: T): T =>
  JSON.parse(JSON.stringify(value).replaceAll("\\\\", "/")) as T;
const has =
  (...paths: string[]) =>
  (path: string) =>
    paths.includes(path.replaceAll("\\", "/"));

test("Windows: Android Studio's SDK, adb and Java at their usual places", () => {
  const tools = slashes(
    androidTools({
      platform: "win32",
      homeDir: "C:/Users/me",
      env: { LOCALAPPDATA: "C:/Users/me/AppData/Local", ProgramFiles: "C:/Program Files" },
      exists: has(
        "C:/Program Files/Android/Android Studio/jbr",
        "C:/Users/me/AppData/Local/Android/Sdk",
        "C:/Users/me/AppData/Local/Android/Sdk/platform-tools/adb.exe",
      ),
    }),
  );
  expect(tools).toEqual({
    studio: true,
    sdk: "C:/Users/me/AppData/Local/Android/Sdk",
    adb: "C:/Users/me/AppData/Local/Android/Sdk/platform-tools/adb.exe",
    javaHome: "C:/Program Files/Android/Android Studio/jbr",
    sdkmanager: null,
    cmake: false,
  });
});

test("Windows: Google's sdkmanager and the build's CMake, once they're there", () => {
  const sdk = "C:/Users/me/AppData/Local/Android/Sdk";
  const tools = slashes(
    androidTools({
      platform: "win32",
      homeDir: "C:/Users/me",
      env: { LOCALAPPDATA: "C:/Users/me/AppData/Local" },
      exists: has(sdk, `${sdk}/cmdline-tools/latest/bin/sdkmanager.bat`, `${sdk}/cmake/3.31.6`),
    }),
  );
  expect(tools).toMatchObject({
    sdkmanager: `${sdk}/cmdline-tools/latest/bin/sdkmanager.bat`,
    cmake: true,
  });
});

test("macOS: Studio installed but its first-run setup not done yet: no SDK", () => {
  const tools = androidTools({
    platform: "darwin",
    homeDir: "/Users/me",
    env: {},
    exists: has("/Applications/Android Studio.app/Contents/jbr/Contents/Home"),
  });
  expect(tools).toEqual({
    studio: true,
    sdk: null,
    adb: null,
    javaHome: "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
    sdkmanager: null,
    // Only the Windows build needs a CMake other than the one the build fetches itself.
    cmake: true,
  });
});

test("Linux: ANDROID_HOME wins over the default place", () => {
  const tools = androidTools({
    platform: "linux",
    homeDir: "/home/me",
    env: { ANDROID_HOME: "/opt/sdk" },
    exists: has("/opt/sdk", "/opt/sdk/platform-tools/adb", "/home/me/Android/Sdk"),
  });
  expect(tools).toMatchObject({
    studio: false,
    sdk: "/opt/sdk",
    adb: "/opt/sdk/platform-tools/adb",
  });
});

test("Java from JAVA_HOME when Studio's own isn't in its usual place", () => {
  const tools = androidTools({
    platform: "linux",
    homeDir: "/home/me",
    env: { JAVA_HOME: "/usr/lib/jvm/java-21" },
    exists: has(
      "/home/me/Android/Sdk",
      "/home/me/Android/Sdk/platform-tools/adb",
      "/usr/lib/jvm/java-21",
    ),
  });
  expect(tools).toMatchObject({ studio: false, javaHome: "/usr/lib/jvm/java-21" });
});

test("plugged-in phones, ready or waiting for Allow", () => {
  const out = [
    "List of devices attached",
    "R5CT1234ABC            device usb:1-1 product:o1sxxx model:SM_G991B device:o1s transport_id:3",
    "emulator-5554          unauthorized usb:1-2 transport_id:4",
    "0123456789AB           no permissions (missing udev rules? user is in the plugdev group); see [http://developer.android.com/tools/device.html] usb:1-3",
    "",
  ].join("\r\n");
  expect(parsePhones(out)).toEqual([
    { serial: "R5CT1234ABC", state: "device", model: "SM G991B" },
    { serial: "emulator-5554", state: "unauthorized", model: null },
    { serial: "0123456789AB", state: "no-permissions", model: null },
  ]);
  expect(parsePhones("List of devices attached\n\n")).toEqual([]);
});

test("the development copy's own link opens it at a server", () => {
  expect(devClientLink("myapp", "http://localhost:8081")).toBe(
    "myapp://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081",
  );
});

const nic = (address: string, internal = false): NetworkInterfaceInfo => ({
  address,
  netmask: "255.255.255.0",
  family: "IPv4",
  mac: "00:00:00:00:00:00",
  internal,
  cidr: null,
});

test("this computer's Wi-Fi address, not WSL's, Docker's or Tailscale's", () => {
  expect(
    wifiAddress({
      "Loopback Pseudo-Interface 1": [nic("127.0.0.1", true)],
      "vEthernet (WSL (Hyper-V firewall))": [nic("172.24.0.1")],
      Tailscale: [nic("100.101.1.2")],
      "Wi-Fi": [nic("192.168.3.225")],
    }),
  ).toBe("192.168.3.225");
  expect(wifiAddress({ docker0: [nic("172.17.0.1")], en0: [nic("10.0.0.7")] })).toBe("10.0.0.7");
  expect(wifiAddress({ lo: [nic("127.0.0.1", true)] })).toBeNull();
});

test("the build's environment: on Windows it asks for the CMake whose Ninja handles long paths", () => {
  const tools = {
    studio: true,
    sdk: "C:/Sdk",
    adb: "C:/Sdk/platform-tools/adb.exe",
    javaHome: "C:/jbr",
    sdkmanager: null,
    cmake: true,
  };
  expect(installEnv(tools, "win32")).toEqual({
    ANDROID_HOME: "C:/Sdk",
    JAVA_HOME: "C:/jbr",
    APP_VARIANT: "development",
    "ORG_GRADLE_PROJECT_android.cmakeVersion": "3.31.6",
  });
  expect(installEnv(tools, "linux")).not.toHaveProperty("ORG_GRADLE_PROJECT_android.cmakeVersion");
});

test("Windows, first time: Google's command-line tools, then CMake 3.31.6 through their sdkmanager", () => {
  const tools = {
    studio: true,
    sdk: "C:\\Sdk",
    adb: "C:\\Sdk\\platform-tools\\adb.exe",
    javaHome: "C:\\jbr",
    sdkmanager: null,
    cmake: false,
  };
  const steps = slashes(cmakeSteps(tools, "win32"));
  expect(steps.map((s) => s.label)).toEqual([
    "Getting Android's command-line tools (once)",
    "Getting CMake 3.31.6 for the Windows build (once)",
  ]);
  expect(steps[0]?.command).toBe("powershell");
  expect(steps[0]?.args.at(-1)).toContain(
    "https://dl.google.com/android/repository/commandlinetools-win-17093898_latest.zip",
  );
  expect(steps[0]?.args.at(-1)).toContain("C:/Sdk/cmdline-tools/latest");
  // Windows' own curl and tar: PowerShell's download crawls behind its progress bar, and its
  // Expand-Archive breaks when started from PowerShell 7 (the wrong Archive module loads).
  expect(steps[0]?.args.at(-1)).toContain("curl.exe -fsSL --retry 3");
  expect(steps[0]?.args.at(-1)).toContain("tar.exe -xf");
  expect(steps[0]?.args.at(-1)).not.toContain("Expand-Archive");
  // A failed download leaves nothing behind.
  expect(steps[0]?.args.at(-1)).toMatch(/finally \{ Remove-Item -Recurse -Force \$t/);
  expect(steps[1]).toMatchObject({
    command: "C:/Sdk/cmdline-tools/latest/bin/sdkmanager.bat",
    args: ["--install", "cmake;3.31.6"],
    env: { JAVA_HOME: "C:/jbr" },
  });
});

test("CMake steps only when they're needed", () => {
  const base = { studio: true, sdk: "C:/Sdk", adb: null, javaHome: "C:/jbr", cmake: false };
  const withTools = { ...base, sdkmanager: "C:/Sdk/cmdline-tools/latest/bin/sdkmanager.bat" };
  expect(cmakeSteps(withTools, "win32").map((s) => s.label)).toEqual([
    "Getting CMake 3.31.6 for the Windows build (once)",
  ]);
  expect(cmakeSteps({ ...withTools, cmake: true }, "win32")).toEqual([]);
  expect(cmakeSteps({ ...base, sdkmanager: null }, "darwin")).toEqual([]);
});

test.runIf(process.platform === "win32")("Windows PowerShell parses the download script", () => {
  const tools = {
    studio: true,
    sdk: String.raw`C:\Users\O'Neil\Sdk`,
    adb: null,
    javaHome: null,
    sdkmanager: null,
    cmake: false,
  };
  const script = cmakeSteps(tools, "win32")[0]?.args.at(-1) ?? "";
  const check = `$e = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:SCRIPT, [ref]$null, [ref]$e); $e.Count`;
  const errors = execFileSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", check], {
    env: { ...process.env, SCRIPT: script },
    encoding: "utf8",
  });
  expect(errors.trim()).toBe("0");
  expect(script).toContain(String.raw`'C:\Users\O''Neil\Sdk\cmdline-tools\latest'`);
});
