// Stand-ins for the key services, for tests and the Assistant's e2e server.
// A fake key is accepted when its value starts with "good"; anything else is refused.
import { on, type FakeCall, type FakeRoute } from "./fake-fetch.ts";

const good = (call: FakeCall) => /^Bearer good/.test(call.headers.get("authorization") ?? "");

/** Cloudflare, Hetzner, DigitalOcean, GitHub and PostHog: bearer tokens starting "good" pass. */
export function fakeKeyServices(): FakeRoute[] {
  const bearer = (pattern: string, json: unknown) =>
    on(pattern, (call) => (good(call) ? { json } : { status: 401, json: {} }));
  return [
    bearer("GET api.cloudflare.com/client/v4/user/tokens/verify", {
      success: true,
      result: { status: "active" },
    }),
    bearer("GET api.hetzner.cloud/v1/locations", { locations: [] }),
    bearer("GET api.digitalocean.com/v2/account", { account: {} }),
    bearer("GET api.github.com/user", { login: "octo" }),
    bearer("GET api.github.com/repos/*/*", { permissions: { admin: true } }),
    bearer("GET us.posthog.com/api/users/@me/", { email: "owner@example.com" }),
    bearer("GET eu.posthog.com/api/users/@me/", { email: "owner@example.com" }),
  ];
}
