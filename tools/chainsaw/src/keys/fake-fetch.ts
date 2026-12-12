// A fetch stand-in for tests: routes each request to a handler by method and URL, and records it.
// Exported so the Assistant's tests and e2e server can fake Infisical and the key services too.

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface FakeCall {
  method: string;
  url: URL;
  headers: Headers;
  body: string;
}

export type FakeReply = { status?: number; json?: unknown; text?: string };
export type FakeRoute = (call: FakeCall) => FakeReply | undefined;

export function fakeFetch(...routes: FakeRoute[]): { fetch: FetchLike; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetch: FetchLike = async (input, init) => {
    const request = new Request(input, init);
    const call: FakeCall = {
      method: request.method,
      url: new URL(request.url),
      headers: request.headers,
      body: await request.text(),
    };
    calls.push(call);
    for (const route of routes) {
      const reply = route(call);
      if (!reply) continue;
      const { status = 200 } = reply;
      if (reply.text !== undefined) return new Response(reply.text, { status });
      return new Response(JSON.stringify(reply.json ?? {}), {
        status,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(
      JSON.stringify({ message: `no fake for ${call.method} ${call.url.href}` }),
      {
        status: 599,
      },
    );
  };
  return { fetch, calls };
}

/** Matches `METHOD host/path` (query ignored); `*` in the path matches one segment. */
export function on(pattern: string, reply: FakeReply | ((call: FakeCall) => FakeReply)): FakeRoute {
  const [method = "GET", where = ""] = pattern.split(" ");
  const regex = new RegExp(
    `^${where.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+")}$`,
  );
  return (call) => {
    if (call.method !== method) return undefined;
    if (!regex.test(call.url.host + call.url.pathname)) return undefined;
    return typeof reply === "function" ? reply(call) : reply;
  };
}
