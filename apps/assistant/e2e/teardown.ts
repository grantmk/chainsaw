// Ends the e2e tmux (psmux on Windows) server (its sessions would otherwise outlive the run, as designed) and
// removes the temp app folders e2e/serve.ts made.
import { execFile } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { findTmux } from "../server/terminals/tmux.ts";
import { removeSocketFile } from "../server/test-helpers.ts";
import { E2E_TMUX_SOCKET } from "./constants.ts";

export default async function teardown(): Promise<void> {
  const program = await findTmux();
  if (program) {
    await promisify(execFile)(program.path, ["-L", E2E_TMUX_SOCKET, "kill-server"]).catch(
      () => undefined,
    );
    await removeSocketFile(E2E_TMUX_SOCKET);
  }
  for (const entry of await readdir(tmpdir())) {
    if (entry.startsWith("assistant-e2e-")) {
      await rm(join(tmpdir(), entry), { recursive: true, force: true });
    }
  }
}
