// Ends the e2e tmux server (its sessions would otherwise outlive the run, as designed) and
// removes the temp app folders e2e/serve.ts made.
import { execFile } from "node:child_process";
import { readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { E2E_TMUX_SOCKET } from "./constants.ts";

export default async function teardown(): Promise<void> {
  await promisify(execFile)("tmux", ["-L", E2E_TMUX_SOCKET, "kill-server"]).catch(() => undefined);
  const dir = join(process.env.TMUX_TMPDIR ?? "/tmp", `tmux-${String(process.getuid?.() ?? 0)}`);
  await rm(join(dir, E2E_TMUX_SOCKET), { force: true });
  for (const entry of await readdir(tmpdir())) {
    if (entry.startsWith("assistant-e2e-")) {
      await rm(join(tmpdir(), entry), { recursive: true, force: true });
    }
  }
}
