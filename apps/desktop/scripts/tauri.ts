/**
 * `pnpm --filter @chainsaw/desktop dev` / `build [--channel <c>] [--debug]` (docs/adr/0034).
 *
 * dev:   a desktop window on Expo's dev server (run `pnpm dev` first), with live reload.
 * build: exports the web app with this channel baked in, then builds the installer for it.
 *        mac-* channels need a Mac; windows-* build on Windows (cross-compiling comes with
 *        `chainsaw ship`, ROADMAP Phase 6).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import { execa } from "execa";
import appConfig from "../../../chainsaw.config.ts";
import {
  channelOverlay,
  defaultChannel,
  desktopConfig,
  isDesktopChannel,
  type Variant,
} from "./config.ts";

const here = dirname(fileURLToPath(import.meta.url));
const desktop = join(here, "..");
const root = join(desktop, "..", "..");
const tauriDir = join(desktop, "src-tauri");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    channel: { type: "string" },
    debug: { type: "boolean", default: false },
    "no-bundle": { type: "boolean", default: false },
  },
});
const command = positionals[0];
if (command !== "dev" && command !== "build") {
  throw new Error("Usage: tauri.ts dev | build [--channel <channel>] [--debug] [--no-bundle]");
}

const channel = values.channel ?? defaultChannel(process.platform);
if (!isDesktopChannel(channel)) throw new Error(`Unknown desktop channel: ${channel}`);
if (channel.startsWith("mac-") && process.platform !== "darwin" && command === "build") {
  throw new Error(`${channel} builds need a Mac (docs/adr/0019).`);
}

const envFile = join(root, ".env");
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const variant = (process.env.APP_VARIANT ??
  (command === "dev" ? "development" : "production")) as Variant;
const apiUrl = process.env.API_URL ?? env.API_URL ?? "http://localhost:3000";
const version =
  process.env.APP_VERSION ??
  (
    JSON.parse(readFileSync(join(root, "apps", "app", "package.json"), "utf8")) as {
      version: string;
    }
  ).version;

// Icons from the app's own icon, so the desktop app always matches it.
await execa(
  "pnpm",
  [
    "exec",
    "tauri",
    "icon",
    join(root, "apps", "app", "assets", "images", "icon.png"),
    "-o",
    join(tauriDir, "icons"),
  ],
  {
    cwd: desktop,
    stdio: "inherit",
  },
);

const generated = desktopConfig(appConfig, { variant, version, apiUrl });
const overlays = [join(tauriDir, "gen", "chainsaw.conf.json")];
mkdirSync(dirname(overlays[0] ?? ""), { recursive: true });
if (command === "dev") {
  const port = process.env.RCT_METRO_PORT ?? env.RCT_METRO_PORT ?? "8081";
  writeFileSync(
    overlays[0] ?? "",
    JSON.stringify({ ...generated, build: { devUrl: `http://localhost:${port}` } }, null, 2),
  );
  console.log(`The desktop window shows the app from http://localhost:${port}, with live reload.`);
} else {
  writeFileSync(overlays[0] ?? "", JSON.stringify(generated, null, 2));
  const overlay = channelOverlay(channel);
  if (overlay) overlays.push(join(tauriDir, overlay));
  // The web build the window shows, with this channel's name in every request and event.
  await execa("pnpm", ["--filter", "@chainsaw/app", "export:web"], {
    cwd: root,
    stdio: "inherit",
    env: {
      DISTRIBUTION_CHANNEL: channel,
      APP_VARIANT: variant,
      APP_ENV: variant,
      APP_VERSION: version,
      API_URL: apiUrl,
      EXPO_PUBLIC_API_URL: apiUrl,
    },
  });
}

const args = [command, ...overlays.flatMap((file) => ["--config", file])];
if (command === "build") {
  if (values.debug) args.push("--debug");
  if (values["no-bundle"]) args.push("--no-bundle");
  if (channel.startsWith("mac-")) args.push("--target", "universal-apple-darwin");
}
await execa("pnpm", ["exec", "tauri", ...args], {
  cwd: desktop,
  stdio: "inherit",
  env: await msvcEnv(),
});

/**
 * Windows: Rust links with the newest Visual Studio it finds, even one without the C++ tools
 * (LNK1104 msvcrt.lib). Ask vswhere for an install that has them and build in its environment.
 */
async function msvcEnv(): Promise<Record<string, string>> {
  if (process.platform !== "win32" || process.env.VCINSTALLDIR) return {};
  const vswhere = join(
    process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Microsoft Visual Studio",
    "Installer",
    "vswhere.exe",
  );
  const found = existsSync(vswhere)
    ? (
        await execa(
          vswhere,
          [
            "-products",
            "*",
            "-latest",
            "-requires",
            "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
            "-property",
            "installationPath",
          ],
          { reject: false },
        )
      ).stdout
        .split(/\r?\n/)[0]
        ?.trim()
    : undefined;
  if (!found) {
    throw new Error(
      'Building the Windows app needs Visual Studio\'s C++ build tools: install Visual Studio Build Tools with "Desktop development with C++" (visualstudio.microsoft.com/downloads), then try again.',
    );
  }
  const devCmd = join(found, "Common7", "Tools", "VsDevCmd.bat");
  const { stdout } = await execa(
    "cmd.exe",
    ["/d", "/s", "/c", `""${devCmd}" -arch=x64 -host_arch=x64 >nul && set"`],
    { windowsVerbatimArguments: true },
  );
  const env: Record<string, string> = {};
  for (const line of stdout.split(/\r?\n/)) {
    const at = line.indexOf("=");
    if (at > 0) env[line.slice(0, at)] = line.slice(at + 1);
  }
  return env;
}
