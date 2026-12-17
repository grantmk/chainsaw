// Starts the Assistant for the e2e tests: a temp copy of the template config (a git repo whose origin
// is a stand-in template), a known token, a throwaway tmux socket and a fake `gh`, so the tests
// never touch your real chainsaw.config.ts, sessions or GitHub account.
import { execFileSync } from "node:child_process";
import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeFetch, fakeKeyServices, memoryStore } from "@chainsaw/cli/keys";
import {
  fakeCloudflare,
  fakeDigitalOceanWorld,
  fakeHetznerWorld,
  fakeSsh,
  fakeWorld,
} from "@chainsaw/cli/provision/fake";
import { startAssistant } from "../server/app.ts";
import { PlainMultiplexer } from "../server/terminals/plain.ts";
import { FakeGitHub } from "../server/test-helpers.ts";
import { fakeParts, fakePhoneParts, fakeSearchPart } from "../server/test-parts.ts";
import { findTmux, TmuxMultiplexer } from "../server/terminals/tmux.ts";
import {
  E2E_PART_PORT,
  E2E_PORT,
  E2E_TEMPLATE_REPO,
  E2E_TMUX_SOCKET as socket,
  E2E_TOKEN,
} from "./constants.ts";

const root = await mkdtemp(join(tmpdir(), "assistant-e2e-"));
await copyFile(
  fileURLToPath(new URL("../../../chainsaw.config.ts", import.meta.url)),
  join(root, "chainsaw.config.ts"),
);
for (const args of [
  ["init", "-q", "-b", "main"],
  [
    "-c",
    "user.name=e2e",
    "-c",
    "user.email=e2e@example.com",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "Template",
  ],
  ["remote", "add", "origin", `https://github.com/${E2E_TEMPLATE_REPO}.git`],
]) {
  execFileSync("git", args, { cwd: root });
}
const program = await findTmux();
const multiplexer = program
  ? new TmuxMultiplexer({ root, program, socket })
  : new PlainMultiplexer({ root });
// What Provision makes in the stand-in accounts; the nameservers count as changed on the second look.
const world = fakeWorld({ zoneActiveAfterReads: 2 });
const assistant = await startAssistant({
  root,
  port: E2E_PORT,
  token: E2E_TOKEN,
  multiplexer,
  ui: true,
  github: new FakeGitHub(),
  templateRepo: E2E_TEMPLATE_REPO,
  // Stand-ins for Docker, WordPress and the rest: the Run page drives real processes, quickly.
  parts: [...fakeParts(E2E_PART_PORT), ...fakePhoneParts(), fakeSearchPart(root)],
  // A stand-in Google: the service account can read the template's example.com, and acme.app,
  // the domain the Details test saves (the specs share this server).
  searchConsole: {
    token: () => Promise.resolve("e2e"),
    fetch: () =>
      Promise.resolve(
        Response.json({
          siteEntry: [
            { siteUrl: "sc-domain:example.com", permissionLevel: "siteRestrictedUser" },
            { siteUrl: "sc-domain:acme.app", permissionLevel: "siteRestrictedUser" },
          ],
        }),
      ),
  },
  // Stand-in key services, and a keychain in memory: tokens starting "good" work.
  keys: {
    store: memoryStore(),
    home: join(root, ".chainsaw-home"),
    // The server providers' price lists come before the key checks' simpler Hetzner stand-in.
    fetch: fakeFetch(
      ...fakeCloudflare(world),
      ...fakeHetznerWorld(world),
      ...fakeDigitalOceanWorld(world),
      ...fakeKeyServices(),
    ).fetch,
  },
  provision: { ssh: fakeSsh(world), waits: { startMs: 2_000, setupMs: 2_000, pollMs: 10 } },
});
console.log(`e2e Assistant on ${assistant.url} (root ${root})`);

// Playwright stops this process without waiting for cleanup; e2e/teardown.ts kills the tmux server.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void assistant.close().finally(() => process.exit(0));
  });
}
