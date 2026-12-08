// Long-running processes the platform check starts (API, worker, web server, Metro) and must stop
// again, children included, on macOS, Linux and Windows.
import { execa } from "execa";

export interface Background {
  name: string;
  stop: () => Promise<void>;
}

/** Starts a command in the background; its output goes to the terminal, prefixed by nothing. */
export function startBackground(
  name: string,
  command: string,
  args: string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv },
): Background {
  const windows = process.platform === "win32";
  const child = execa(command, args, {
    cwd: options.cwd,
    env: options.env ?? {},
    stdio: "inherit",
    // POSIX: its own process group, so stopping it reaches the children too (pnpm → node → …).
    detached: !windows,
    cleanup: true,
    reject: false,
  });
  let exited = false;
  const done = child.then(() => {
    exited = true;
  });
  return {
    name,
    stop: async () => {
      const pid = child.pid;
      if (pid !== undefined && !exited) {
        try {
          if (windows) {
            // /T: the whole tree; Windows has no process groups to signal.
            await execa("taskkill", ["/pid", String(pid), "/T", "/F"], { reject: false });
          } else {
            process.kill(-pid, "SIGTERM");
          }
        } catch {
          // already gone
        }
      }
      await done;
    },
  };
}

/** Waits until `url` answers 2xx (and its body passes `accept`, when given). */
export async function waitForUrl(
  url: string,
  options: { timeoutMs?: number; accept?: (body: string) => boolean } = {},
): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 90_000);
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      const body = await res.text();
      if (res.ok && (options.accept?.(body) ?? true)) return;
      last = `HTTP ${String(res.status)}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${url} didn't answer in time (${last})`);
}
