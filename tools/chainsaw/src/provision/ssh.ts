// SSH for provisioning (docs/adr/0047), with ssh2 so it behaves the same on macOS, Windows and
// Linux: the deploy key, and running one command on a new server. Never logs a key.
import { createHash } from "node:crypto";
import ssh2 from "ssh2";

// ssh2 is CommonJS: Node gives an ES module only its default export.
const { Client, utils } = ssh2;

export interface DeployKey {
  privateKey: string;
  publicKey: string;
}

/** A new ed25519 key pair in OpenSSH format. */
export function makeDeployKey(comment: string): DeployKey {
  const pair = utils.generateKeyPairSync("ed25519", { comment });
  return { privateKey: pair.private, publicKey: pair.public.trim() };
}

export interface SshTarget {
  host: string;
  /** 22 unless given (tests use a local server). */
  port?: number;
  user: string;
  privateKey: string;
  /** The server's host key fingerprint seen before; a different one is refused. */
  hostKey?: string;
}

export interface SshResult {
  code: number;
  stdout: string;
  /** SHA-256 of the server's host key, to remember for next time. */
  hostKey: string;
}

/** Not up yet; up but the key was refused; or not the server seen before. */
export type SshFailure = "unreachable" | "denied" | "host-key";

export class SshError extends Error {
  readonly kind: SshFailure;
  constructor(message: string, kind: SshFailure) {
    super(message);
    this.name = "SshError";
    this.kind = kind;
  }
}

export type SshRun = (target: SshTarget, command: string, timeoutMs: number) => Promise<SshResult>;

export const sshRun: SshRun = (target, command, timeoutMs) =>
  new Promise((resolve, reject) => {
    const client = new Client();
    let seen = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client.end();
      fn();
    };
    const timer = setTimeout(() => {
      finish(() => {
        reject(new SshError("The server didn't answer in time.", "unreachable"));
      });
    }, timeoutMs);
    client.on("ready", () => {
      client.exec(command, (error, stream) => {
        if (error) {
          finish(() => {
            reject(new SshError(error.message, "unreachable"));
          });
          return;
        }
        let stdout = "";
        stream.on("data", (chunk: Buffer) => {
          stdout += chunk.toString("utf8");
        });
        stream.stderr.on("data", () => undefined);
        stream.on("close", (code: number | null) => {
          finish(() => {
            resolve({ code: code ?? 1, stdout, hostKey: seen });
          });
        });
      });
    });
    client.on("error", (error) => {
      const kind: SshFailure = /verification failed/i.test(error.message)
        ? "host-key"
        : /authentication/i.test(error.message)
          ? "denied"
          : "unreachable";
      finish(() => {
        reject(new SshError(error.message, kind));
      });
    });
    client.connect({
      host: target.host,
      port: target.port ?? 22,
      username: target.user,
      privateKey: target.privateKey,
      readyTimeout: timeoutMs,
      hostVerifier: (key: Buffer) => {
        seen = `SHA256:${createHash("sha256").update(key).digest("base64").replace(/=+$/, "")}`;
        return target.hostKey === undefined || target.hostKey === seen;
      },
    });
  });
