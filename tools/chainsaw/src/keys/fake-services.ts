// Stand-ins for Infisical and the key services, for tests and the Assistant's e2e server.
// A fake key is accepted when its value starts with "good"; anything else is refused.
import { on, type FakeCall, type FakeRoute } from "./fake-fetch.ts";

export interface FakeInfisicalState {
  clientSecret: string;
  projects: { id: string; name: string; slug: string }[];
  folders: Set<string>;
  /** Saved values by project id, then name. */
  secrets: Map<string, Map<string, string>>;
}

export function fakeInfisicalState(clientSecret = "good-secret"): FakeInfisicalState {
  return { clientSecret, projects: [], folders: new Set(), secrets: new Map() };
}

const body = (call: FakeCall) => JSON.parse(call.body || "{}") as Record<string, unknown>;

export function fakeInfisical(state: FakeInfisicalState, host = "app.infisical.com"): FakeRoute[] {
  const authed = (call: FakeCall) => call.headers.get("authorization") === "Bearer fake-token";
  const denied = { status: 401, json: { message: "Token missing" } };
  return [
    on(`POST ${host}/api/v1/auth/universal-auth/login`, (call) =>
      body(call).clientSecret === state.clientSecret
        ? { json: { accessToken: "fake-token", expiresIn: 7200, tokenType: "Bearer" } }
        : { status: 401, json: { message: "Invalid credentials" } },
    ),
    on(`GET ${host}/api/v1/projects`, (call) =>
      authed(call)
        ? { json: { projects: state.projects, totalCount: state.projects.length } }
        : denied,
    ),
    on(`POST ${host}/api/v1/projects`, (call) => {
      if (!authed(call)) return denied;
      const b = body(call);
      const project = {
        id: `proj-${String(state.projects.length + 1)}`,
        name: String(b.projectName),
        slug: String(b.slug),
      };
      state.projects.push(project);
      return { json: { project } };
    }),
    on(`POST ${host}/api/v2/folders`, (call) => {
      if (!authed(call)) return denied;
      const key = `${String(body(call).projectId)}:${String(body(call).name)}`;
      if (state.folders.has(key)) {
        return { status: 400, json: { message: "Folder with name 'bootstrap' already exists" } };
      }
      state.folders.add(key);
      return { json: { folder: { id: key } } };
    }),
    on(`PATCH ${host}/api/v4/secrets/batch`, (call) => {
      if (!authed(call)) return denied;
      const b = body(call) as {
        projectId: string;
        secrets: { secretKey: string; secretValue: string }[];
      };
      const saved = state.secrets.get(b.projectId) ?? new Map<string, string>();
      for (const s of b.secrets) saved.set(s.secretKey, s.secretValue);
      state.secrets.set(b.projectId, saved);
      return { json: { secrets: [] } };
    }),
    on(`GET ${host}/api/v4/secrets`, (call) => {
      if (!authed(call)) return denied;
      const projectId = call.url.searchParams.get("projectId") ?? "";
      if (!state.folders.has(`${projectId}:bootstrap`))
        return { status: 404, json: { message: "Folder not found" } };
      const view = call.url.searchParams.get("viewSecretValue") !== "false";
      const saved = state.secrets.get(projectId) ?? new Map<string, string>();
      return {
        json: {
          secrets: [...saved].map(([secretKey, value]) => ({
            secretKey,
            secretValue: view ? value : "<hidden-by-infisical>",
          })),
          imports: [],
        },
      };
    }),
  ];
}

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
