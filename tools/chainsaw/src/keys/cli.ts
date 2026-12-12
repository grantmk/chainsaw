// `chainsaw keys check` and `chainsaw keys keychain-test` (docs/adr/0039). Never prints a value.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { AppConfig } from "@chainsaw/config/app";
import { keysFor, missingKeys } from "./catalog.ts";
import { createKeys } from "./service.ts";
import { defaultStore, keychainWorks } from "./store.ts";

async function loadConfig(root: string): Promise<AppConfig> {
  const { default: config } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as {
    default: AppConfig;
  };
  return config;
}

export async function keysCheck(root: string): Promise<number> {
  const config = await loadConfig(root);
  const keys = createKeys({ root, store: await defaultStore() });
  const check = await keys.checkAll(config);
  for (const spec of keysFor(config)) {
    const result = check.results[spec.id];
    const mark = !result ? "·" : result.ok ? "✓" : "✖";
    console.log(`${mark} ${spec.service}: ${result?.detail ?? "not saved yet"}`);
  }
  const passed = Object.fromEntries(Object.entries(check.results).map(([id, r]) => [id, r.ok]));
  const missing = missingKeys(config, passed);
  console.log(missing.length ? `\nStill needed: ${missing.join(", ")}.` : "\nEvery key works.");
  return missing.length ? 1 : 0;
}

export async function keychainTest(): Promise<number> {
  if (await keychainWorks()) {
    console.log("✓ The keychain works on this computer.");
    return 0;
  }
  console.log(
    "✖ No working keychain here. The Assistant keeps the Infisical identity in ~/.chainsaw/infisical.json (owner-only) instead.",
  );
  return 1;
}
