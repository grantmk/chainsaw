// `pnpm assistant`: starts the Assistant on 127.0.0.1 and opens it in the browser (docs/adr/0027).
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";
import open from "open";
import { assistantConfig } from "../assistant.config.ts";
import { startAssistant } from "./app.ts";
import { newToken } from "./security.ts";
import type { Multiplexer } from "./terminals/multiplexer.ts";
import { PlainMultiplexer } from "./terminals/plain.ts";
import { findTmux, TmuxMultiplexer } from "./terminals/tmux.ts";

const { values } = parseArgs({
  // pnpm may pass a literal "--" through before our flags.
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    port: { type: "string" },
    "no-open": { type: "boolean", default: false },
    "allow-root": { type: "boolean", default: false },
  },
  // No --host: the Assistant runs a shell, so it only ever listens on 127.0.0.1.
  strict: true,
});

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
      .once("error", () => {
        resolve(false);
      })
      .once("listening", () => {
        probe.close(() => {
          resolve(true);
        });
      })
      .listen(port, "127.0.0.1");
  });
}

async function freePort(first: number): Promise<number> {
  for (let port = first; port < first + 20; port++) {
    if (await portFree(port)) return port;
  }
  throw new Error(`No free port between ${first} and ${first + 19}; pass --port.`);
}

if (process.getuid?.() === 0 && !values["allow-root"]) {
  console.error(
    "The Assistant gives its browser page a shell, so it won't run as root.\n" +
      "Run it as your normal user, or pass --allow-root if you're sure (e.g. a throwaway container).",
  );
  process.exit(1);
}

const root = fileURLToPath(new URL("../../..", import.meta.url));
// This project's own port from .env (pnpm bootstrap picks one per project), so several projects'
// Assistants run side by side at stable addresses; before bootstrap, the first free one.
const envFile = join(root, ".env");
const preferred = Number(
  existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")).ASSISTANT_PORT : undefined,
);
const port = values.port
  ? Number(values.port)
  : await freePort(Number.isInteger(preferred) && preferred > 0 ? preferred : assistantConfig.port);
const program = await findTmux();
const multiplexer: Multiplexer = program
  ? new TmuxMultiplexer({ root, program })
  : new PlainMultiplexer({ root });

const token = newToken();
const assistant = await startAssistant({
  root,
  port,
  token,
  multiplexer,
  ui: true,
});
const link = `${assistant.url}?token=${token}`;

console.log(`\n  chainsaw Assistant: ${link}\n`);
if (multiplexer.mode === "plain") {
  console.log(
    `  ${multiplexer.program} isn't installed, so terminals stop when the Assistant stops.\n` +
      `  For terminals that keep running: ${multiplexer.installHint ?? ""}\n`,
  );
}
console.log(
  "  Keep this link private: it opens a shell on this machine. Ctrl+C stops the Assistant.\n",
);
if (!values["no-open"]) {
  await open(link).catch(() => {
    console.log("  (Couldn't open a browser; copy the link above.)");
  });
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void assistant.close().finally(() => process.exit(0));
  });
}
