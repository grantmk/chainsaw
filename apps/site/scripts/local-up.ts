/**
 * `pnpm site:up`: the marketing site on this machine (docs/adr/0035). Writes the plugin's settings,
 * starts WordPress + MariaDB (Compose profile `site`), and on first run installs WordPress with the
 * chainsaw theme and its pages. Safe to run again: it only adds what's missing.
 *
 * Local only: WordPress listens on 127.0.0.1, and its admin login is admin / admin.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { execa } from "execa";
import appConfig from "../../../chainsaw.config.ts";
import { siteConfig } from "./site-config.ts";
import { SITE_PAGES } from "./pages.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const envFile = `${root}.env`;
if (!existsSync(envFile)) throw new Error("No .env yet: run `pnpm bootstrap` first.");
const env = parseEnv(readFileSync(envFile, "utf8"));
const port = env.SITE_PORT ?? "8090";
const url = `http://localhost:${port}`;

writeFileSync(
  new URL("../mu-plugins/chainsaw-site/site-config.json", import.meta.url),
  `${JSON.stringify(siteConfig(appConfig), null, 2)}\n`,
);

const compose = ["compose", "--env-file", ".env", "-f", "infra/docker-compose.yml"];
await execa("docker", [...compose, "--profile", "site", "up", "-d", "--wait", "wordpress"], {
  cwd: root,
  stdio: "inherit",
});

async function wp(...args: string[]): Promise<string> {
  const result = await execa(
    "docker",
    [
      ...compose,
      "--profile",
      "site",
      "--profile",
      "site-cli",
      "run",
      "--rm",
      "-T",
      "wpcli",
      "wp",
      ...args,
    ],
    { cwd: root, reject: false },
  );
  if (result.exitCode !== 0 && args[0] !== "core") {
    throw new Error(`wp ${args.join(" ")}: ${result.stderr}`);
  }
  return result.exitCode === 0 ? result.stdout.trim() : "";
}

const email = /<([^>]+)>/.exec(appConfig.emailFrom)?.[1] ?? "admin@example.com";
if (
  (
    await execa(
      "docker",
      [
        ...compose,
        "--profile",
        "site",
        "--profile",
        "site-cli",
        "run",
        "--rm",
        "-T",
        "wpcli",
        "wp",
        "core",
        "is-installed",
      ],
      { cwd: root, reject: false },
    )
  ).exitCode !== 0
) {
  await wp(
    "core",
    "install",
    `--url=${url}`,
    `--title=${appConfig.name}`,
    "--admin_user=admin",
    "--admin_password=admin",
    `--admin_email=${email}`,
    "--skip-email",
  );
}
await wp("theme", "activate", "chainsaw");
await wp("option", "update", "blogname", appConfig.name);
await wp("option", "update", "blogdescription", appConfig.description);
await wp("rewrite", "structure", "/%postname%/");
// WordPress's sample content isn't ours.
for (const [type, name] of [
  ["page", "sample-page"],
  ["post", "hello-world"],
] as const) {
  const sample = await wp("post", "list", `--post_type=${type}`, `--name=${name}`, "--field=ID");
  if (sample) await wp("post", "delete", sample, "--force");
}

for (const page of SITE_PAGES) {
  const existing = await wp(
    "post",
    "list",
    "--post_type=page",
    `--name=${page.slug}`,
    "--field=ID",
  );
  const id =
    existing ||
    (await wp(
      "post",
      "create",
      "--post_type=page",
      "--post_status=publish",
      `--post_title=${page.title}`,
      `--post_name=${page.slug}`,
      `--post_content=${page.content(appConfig)}`,
      "--porcelain",
    ));
  if (page.slug === "home") {
    await wp("option", "update", "show_on_front", "page");
    await wp("option", "update", "page_on_front", id);
  }
  if (page.slug === "privacy-policy")
    await wp("option", "update", "wp_page_for_privacy_policy", id);
}

console.log(`\nMarketing site: ${url}  (admin: ${url}/wp-admin, admin / admin, this machine only)`);
