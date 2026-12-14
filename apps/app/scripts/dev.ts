/// <reference types="node" />
// `pnpm dev` for the app: starts Expo on this project's own port with its API URL, both read from
// the repo's .env (written by `pnpm bootstrap`), so several chainsaw projects can run at once.
// Only these two values are passed on: the rest of .env holds server secrets.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";

const envFile = new URL("../../../.env", import.meta.url);
const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {};
const picked: Record<string, string> = {};
if (env.RCT_METRO_PORT) picked.RCT_METRO_PORT = env.RCT_METRO_PORT;
// The Assistant's tunnel sets API_URL (with EXPO_PACKAGER_PROXY_URL) for this run: it wins.
const apiUrl = process.env.API_URL ?? env.API_URL;
if (apiUrl) picked.API_URL = apiUrl;

// Run Expo's CLI with this Node directly: no shell, so it behaves the same on Windows.
const cli = createRequire(import.meta.url).resolve("expo/bin/cli");
const child = spawn(process.execPath, [cli, "start", ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ...picked },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    child.kill(signal);
  });
}
child.on("exit", (code: number | null) => {
  process.exit(code ?? 0);
});
