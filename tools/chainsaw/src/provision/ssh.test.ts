// sshRun against a real SSH server (ssh2's own) on this computer: key login, the command's
// output, the host key remembered and enforced, and a key that isn't let in.
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ssh2 from "ssh2";
import { cloudInit } from "./cloud-init.ts";
import { makeDeployKey, sshRun, SshError } from "./ssh.ts";

const { Server, utils } = ssh2;
const deploy = makeDeployKey("tidy-deploy");
const allowed = utils.parseKey(deploy.publicKey);
let server: InstanceType<typeof Server>;
let port = 0;

beforeAll(async () => {
  const hostKey = utils.generateKeyPairSync("ed25519").private;
  server = new Server({ hostKeys: [hostKey] }, (client) => {
    // A client that walks away (the host-key test) is an error on this side; nothing to do.
    client.on("error", () => undefined);
    client.on("authentication", (ctx) => {
      if (ctx.method !== "publickey" || allowed instanceof Error) {
        ctx.reject(["publickey"]);
        return;
      }
      const same =
        ctx.username === "deploy" &&
        ctx.key.algo === allowed.type &&
        ctx.key.data.equals(allowed.getPublicSSH());
      if (!same) {
        ctx.reject(["publickey"]);
        return;
      }
      if (ctx.signature && ctx.blob && !allowed.verify(ctx.blob, ctx.signature, ctx.hashAlgo)) {
        ctx.reject(["publickey"]);
        return;
      }
      ctx.accept();
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        accept().on("exec", (acceptExec, _reject, info) => {
          const stream = acceptExec();
          stream.write(`ran: ${info.command}\n`);
          stream.exit(0);
          stream.end();
        });
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
});

describe("makeDeployKey", () => {
  it("makes an OpenSSH ed25519 pair that cloud-init takes", () => {
    expect(deploy.privateKey).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----/);
    expect(deploy.publicKey).toMatch(/^ssh-ed25519 \S+ tidy-deploy$/);
    expect(cloudInit(deploy.publicKey)).toContain(`      - ${deploy.publicKey}\n`);
  });
});

describe("sshRun", () => {
  const target = () => ({ host: "127.0.0.1", port, user: "deploy", privateKey: deploy.privateKey });

  it("runs the command with the deploy key and says which host key it saw", async () => {
    const result = await sshRun(target(), "cloud-init status", 5_000);
    expect(result.stdout).toBe("ran: cloud-init status\n");
    expect(result.code).toBe(0);
    expect(result.hostKey).toMatch(/^SHA256:[A-Za-z0-9+/]+$/);
    const again = await sshRun({ ...target(), hostKey: result.hostKey }, "true", 5_000);
    expect(again.code).toBe(0);
  });

  it("refuses a server whose host key changed", async () => {
    await expect(
      sshRun({ ...target(), hostKey: "SHA256:someone-else" }, "true", 5_000),
    ).rejects.toMatchObject({ kind: "host-key" });
  });

  it("tells a refused key from a server that isn't up", async () => {
    const other = makeDeployKey("other");
    await expect(
      sshRun({ ...target(), privateKey: other.privateKey }, "true", 5_000),
    ).rejects.toMatchObject({ kind: "denied" });
    const error: unknown = await sshRun({ ...target(), port: 1 }, "true", 5_000).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(SshError);
    expect(error).toMatchObject({ kind: "unreachable" });
  });
});
