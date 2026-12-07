import { pathToFileURL } from "node:url";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execa } from "execa";
import type { AppConfig } from "@chainsaw/config";
import { repoRoot } from "./git.ts";
import {
  allocatePorts,
  portsOf,
  readRegistry,
  registerPorts,
  takenBy,
  type Ports,
} from "./ports.ts";
import { composeName, renderDevEnv } from "./setup-env.ts";
import { skillsMode } from "./skills-mode.ts";

/** Clone → running dev environment: .env, Docker services, migrations, seed data. Idempotent. */
export async function setup(cwd: string): Promise<void> {
  const root = await repoRoot(cwd);
  const envPath = join(root, ".env");
  const { default: appConfig } = (await import(
    pathToFileURL(join(root, "chainsaw.config.ts")).href
  )) as {
    default: AppConfig;
  };

  let ports: Ports;
  if (existsSync(envPath)) {
    ports = portsOf(readFileSync(envPath, "utf8"));
    console.log("▶ .env exists, keeping it");
  } else {
    // A block of local ports no other chainsaw project on this machine uses (docs/DEBUGGING.md).
    ports = await allocatePorts(takenBy(await readRegistry(), root));
    writeFileSync(
      envPath,
      renderDevEnv(readFileSync(join(root, ".env.example"), "utf8"), {
        slug: appConfig.slug,
        root,
        ports,
      }),
      { mode: 0o600 },
    );
    console.log(
      `▶ Created .env (fresh auth secret, Compose project ${composeName({ slug: appConfig.slug, root })}, ` +
        `API on :${String(ports.PORT)}, Expo on :${String(ports.RCT_METRO_PORT)})`,
    );
  }
  await registerPorts(root, ports);

  const run = (cmd: string, args: string[]) => execa(cmd, args, { cwd: root, stdio: "inherit" });
  console.log("▶ Starting Postgres + Mailpit");
  await run("pnpm", ["services:up"]);
  console.log("▶ Migrating");
  await run("pnpm", ["db:migrate"]);
  console.log("▶ Seeding sample data");
  await run("pnpm", ["db:seed"]);
  const lockPath = join(root, "skills-lock.json");
  const mode = skillsMode(existsSync(lockPath) ? readFileSync(lockPath, "utf8") : null);
  console.log(
    mode === "all"
      ? "▶ Restoring agent skills (pinned in package.json)"
      : "▶ Linking chainsaw's own agent skills",
  );
  await run("pnpm", [mode === "all" ? "skills:sync" : "skills:local"]);
  console.log(
    `\n✔ Ready. Run \`pnpm dev\`: API http://localhost:${String(ports.PORT)}, ` +
      `Expo http://localhost:${String(ports.RCT_METRO_PORT)}, ` +
      `Mailpit http://localhost:${String(ports.MAILPIT_UI_PORT)}`,
  );
}
