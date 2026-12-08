import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { startHarness, type Harness } from "./test-helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h?.stop());

describe("who can reach the Assistant", () => {
  it("listens on 127.0.0.1 only", () => {
    expect((h.assistant.server.address() as AddressInfo).address).toBe("127.0.0.1");
  });

  it("refuses requests without the token", async () => {
    expect((await h.call("GET", "/api/config")).status).toBe(401);
    expect((await h.call("GET", "/")).status).toBe(401);
  });

  it("refuses a wrong token", async () => {
    const res = await h.call("GET", "/api/config", {
      headers: { cookie: `chainsaw_assistant_${String(h.port)}=nope` },
    });
    expect(res.status).toBe(401);
    expect((await h.call("GET", "/?token=nope")).status).toBe(401);
  });

  it("swaps the link's token for a strict, HttpOnly cookie and drops it from the URL", async () => {
    const res = await h.call("GET", `/?token=${h.token}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("/");
    const setCookie = String(res.headers["set-cookie"]);
    expect(setCookie).toContain(`chainsaw_assistant_${String(h.port)}=${h.token}`);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
  });

  it("refuses another Host even with the token (DNS rebinding)", async () => {
    const res = await h.call("GET", "/api/config", {
      headers: { host: `evil.example:${String(h.port)}`, cookie: h.cookie },
    });
    expect(res.status).toBe(403);
    const link = await h.call("GET", `/?token=${h.token}`, {
      headers: { host: `evil.example:${String(h.port)}` },
    });
    expect(link.status).toBe(403);
  });

  it("answers its own page with the cookie", async () => {
    const res = await h.call("GET", "/api/config", { headers: { cookie: h.cookie } });
    expect(res.status).toBe(200);
  });

  it("refuses writes without our Origin, even with the cookie", async () => {
    const body = { label: "x" };
    const none = await h.call("POST", "/api/terminals", { headers: { cookie: h.cookie }, body });
    expect(none.status).toBe(403);
    const evil = await h.call("POST", "/api/terminals", {
      headers: { cookie: h.cookie, origin: "https://evil.example" },
      body,
    });
    expect(evil.status).toBe(403);
    expect(h.multiplexer.sessions.size).toBe(0);
  });

  it("refuses reads from another Origin", async () => {
    const res = await h.call("GET", "/api/config", {
      headers: { cookie: h.cookie, origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
  });

  it("sends no CORS headers", async () => {
    const res = await h.call("GET", "/api/config", { headers: { cookie: h.cookie } });
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("terminal WebSockets", () => {
  function connect(headers: Record<string, string>) {
    return new Promise<{ ok: boolean; first?: string; ws?: WebSocket }>((resolve) => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${String(h.port)}/api/terminals/chainsaw-test-0/attach?cols=80&rows=24`,
        { headers },
      );
      ws.once("message", (data: Buffer) => {
        resolve({ ok: true, first: data.toString("utf8"), ws });
      });
      ws.once("error", () => {
        resolve({ ok: false });
      });
    });
  }

  beforeAll(async () => {
    await h.multiplexer.create("Test");
  });

  it("refuses a socket without the cookie", async () => {
    expect((await connect({ origin: h.origin })).ok).toBe(false);
  });

  it("refuses a socket without our Origin", async () => {
    expect((await connect({ cookie: h.cookie })).ok).toBe(false);
    expect((await connect({ cookie: h.cookie, origin: "https://evil.example" })).ok).toBe(false);
  });

  it("connects our page, replays the backlog and passes input through", async () => {
    const result = await connect({ cookie: h.cookie, origin: h.origin });
    expect(result.ok).toBe(true);
    expect(result.first).toBe("hello\r\n");
    const ws = result.ws;
    if (!ws) throw new Error("no socket");
    const echoed = new Promise<string>((resolve) => {
      ws.once("message", (data: Buffer) => {
        resolve(data.toString("utf8"));
      });
    });
    ws.send(JSON.stringify({ type: "input", data: "ls\r" }));
    expect(await echoed).toBe("echo:ls\r");
    ws.close();
  });
});
