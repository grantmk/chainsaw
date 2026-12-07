// Starts the Assistant for the e2e tests: a temp copy of the template config, a known token and a
// throwaway tmux socket, so the tests never touch your real chainsaw.config.ts or sessions.
import { copyFile, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startAssistant } from "../server/app.ts";
import { PlainMultiplexer } from "../server/terminals/plain.ts";
import { findTmux, TmuxMultiplexer } from "../server/terminals/tmux.ts";
import { E2E_PORT, E2E_TMUX_SOCKET as socket, E2E_TOKEN } from "./constants.ts";

const root = await mkdtemp(join(tmpdir(), "assistant-e2e-"));
await copyFile(
  fileURLToPath(new URL("../../../chainsaw.config.ts", import.meta.url)),
  join(root, "chainsaw.config.ts"),
);
const program = await findTmux();
const multiplexer = program
  ? new TmuxMultiplexer({ root, program, socket })
  : new PlainMultiplexer({ root });
const assistant = await startAssistant({
  root,
  port: E2E_PORT,
  token: E2E_TOKEN,
  multiplexer,
  ui: true,
});
console.log(`e2e Assistant on ${assistant.url} (root ${root})`);

// Playwright stops this process without waiting for cleanup; e2e/teardown.ts kills the tmux server.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void assistant.close().finally(() => process.exit(0));
  });
}
