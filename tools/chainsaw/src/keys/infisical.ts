// Infisical's REST API, signed in as a machine identity (docs/adr/0039). Checked 2026-12-12
// against app.infisical.com/api/docs/json: v4 secrets, v1 projects, v2 folders, Universal Auth.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { FetchLike } from "./fake-fetch.ts";

export const INFISICAL_REGIONS = {
  us: "https://app.infisical.com",
  eu: "https://eu.infisical.com",
} as const;

export const infisicalIdentitySchema = z.object({
  domain: z.enum([INFISICAL_REGIONS.us, INFISICAL_REGIONS.eu]),
  clientId: z.string().trim().min(1, "is required").max(200),
  clientSecret: z.string().trim().min(1, "is required").max(500),
});
export type InfisicalIdentity = z.infer<typeof infisicalIdentitySchema>;

/** Bootstrap keys live in production's environment, in their own folder (docs/PROVISIONING.md). */
export const BOOTSTRAP_ENV = "prod";
export const BOOTSTRAP_PATH = "/bootstrap";
export const PROJECT_FILE = ".infisical.yaml";

export type InfisicalProblem = "bad-identity" | "no-permission" | "unreachable" | "other";

export class InfisicalError extends Error {
  readonly code: InfisicalProblem;
  constructor(code: InfisicalProblem, message: string) {
    super(message);
    this.name = "InfisicalError";
    this.code = code;
  }
}

const loginSchema = z.object({ accessToken: z.string().min(1) });
const projectSchema = z.object({ id: z.string(), name: z.string(), slug: z.string().optional() });
const projectsSchema = z.object({ projects: z.array(projectSchema) });
const createdSchema = z.object({ project: projectSchema });
const secretsSchema = z.object({
  secrets: z.array(z.object({ secretKey: z.string(), secretValue: z.string().optional() })),
});
const errorSchema = z.object({ message: z.string() }).partial();

export interface Project {
  id: string;
  name: string;
}

export interface InfisicalClient {
  login(): Promise<void>;
  findOrCreateProject(slug: string, name: string): Promise<Project>;
  ensureFolder(projectId: string): Promise<void>;
  upsert(projectId: string, values: Record<string, string>): Promise<void>;
  names(projectId: string): Promise<string[]>;
  values(projectId: string, names: readonly string[]): Promise<Record<string, string>>;
}

export function createInfisical(
  identity: InfisicalIdentity,
  options: { fetch?: FetchLike } = {},
): InfisicalClient {
  const fetch = options.fetch ?? globalThis.fetch;
  let token: string | null = null;

  async function send(
    method: string,
    path: string,
    body?: unknown,
    auth = true,
  ): Promise<Response> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth) headers.authorization = `Bearer ${await accessToken()}`;
    try {
      return await fetch(`${identity.domain}${path}`, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new InfisicalError(
        "unreachable",
        `Couldn't reach Infisical at ${identity.domain}. Check your internet connection.`,
      );
    }
  }

  async function message(response: Response): Promise<string> {
    const parsed = errorSchema.safeParse(await response.json().catch(() => ({})));
    return (parsed.success ? parsed.data.message : undefined) ?? `HTTP ${String(response.status)}`;
  }

  async function fail(response: Response, doing: string): Promise<never> {
    const why = await message(response);
    if (response.status === 401) {
      throw new InfisicalError(
        "bad-identity",
        "Infisical didn't accept the client ID and secret. Check you chose the region where you made the identity; otherwise make a new client secret and paste both again.",
      );
    }
    if (response.status === 403) {
      throw new InfisicalError(
        "no-permission",
        `Infisical refused to let the identity ${doing}. In Infisical, open Organization → Access Control → Identities and give it the Admin role.`,
      );
    }
    throw new InfisicalError("other", `Infisical couldn't ${doing}: ${why}`);
  }

  async function accessToken(): Promise<string> {
    if (token) return token;
    const response = await send(
      "POST",
      "/api/v1/auth/universal-auth/login",
      { clientId: identity.clientId, clientSecret: identity.clientSecret },
      false,
    );
    // A wrong secret comes back as 401 (or 400 from older servers): both mean the identity is wrong.
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new InfisicalError(
        "bad-identity",
        "Infisical didn't accept the client ID and secret. Check you chose the region where you made the identity; otherwise make a new client secret and paste both again.",
      );
    }
    if (!response.ok) await fail(response, "sign in");
    token = loginSchema.parse(await response.json()).accessToken;
    return token;
  }

  const secretsQuery = (projectId: string, view: boolean) =>
    new URLSearchParams({
      projectId,
      environment: BOOTSTRAP_ENV,
      secretPath: BOOTSTRAP_PATH,
      viewSecretValue: String(view),
      includeImports: "false",
    }).toString();

  async function list(projectId: string, view: boolean) {
    const response = await send("GET", `/api/v4/secrets?${secretsQuery(projectId, view)}`);
    // The folder appears with the first key saved; before that, there are no keys.
    if (response.status === 404) return [];
    if (!response.ok) await fail(response, "read the keys");
    return secretsSchema.parse(await response.json()).secrets;
  }

  return {
    async login() {
      await accessToken();
    },

    async findOrCreateProject(slug, name) {
      const listed = await send("GET", "/api/v1/projects?type=secret-manager&limit=100");
      if (!listed.ok) await fail(listed, "list its projects");
      const found = projectsSchema.parse(await listed.json()).projects.find((p) => p.slug === slug);
      if (found) return { id: found.id, name: found.name };
      const created = await send("POST", "/api/v1/projects", {
        projectName: name.slice(0, 64),
        slug,
        projectDescription: `Bootstrap and app secrets for ${name} (chainsaw).`,
        type: "secret-manager",
        shouldCreateDefaultEnvs: true,
      });
      if (!created.ok) await fail(created, "create a project");
      const { project } = createdSchema.parse(await created.json());
      return { id: project.id, name: project.name };
    },

    async ensureFolder(projectId) {
      const response = await send("POST", "/api/v2/folders", {
        projectId,
        environment: BOOTSTRAP_ENV,
        name: BOOTSTRAP_PATH.slice(1),
        path: "/",
      });
      if (response.ok) return;
      if (response.status === 400 && /already exists/i.test(await message(response.clone())))
        return;
      await fail(response, "create the bootstrap folder");
    },

    async upsert(projectId, values) {
      const response = await send("PATCH", "/api/v4/secrets/batch", {
        projectId,
        environment: BOOTSTRAP_ENV,
        secretPath: BOOTSTRAP_PATH,
        mode: "upsert",
        secrets: Object.entries(values).map(([secretKey, secretValue]) =>
          secretValue.includes("\n")
            ? { secretKey, secretValue, skipMultilineEncoding: true }
            : { secretKey, secretValue },
        ),
      });
      if (!response.ok) await fail(response, "save the key");
    },

    async names(projectId) {
      return (await list(projectId, false)).map((s) => s.secretKey);
    },

    async values(projectId, names) {
      const wanted = new Set(names);
      const out: Record<string, string> = {};
      for (const s of await list(projectId, true)) {
        if (wanted.has(s.secretKey) && s.secretValue !== undefined)
          out[s.secretKey] = s.secretValue;
      }
      return out;
    },
  };
}

export interface ProjectFile {
  domain: string;
  projectId: string;
}

/** `.infisical.yaml` in the format `infisical init` writes, so `infisical run` finds the project. */
export async function writeProjectFile(root: string, file: ProjectFile): Promise<void> {
  const text = [
    "# The app's Infisical project (docs/adr/0039). No secrets here: safe to commit.",
    "version: 1",
    "general:",
    `  domain: ${file.domain}`,
    "secrets-management:",
    `  project-id: ${file.projectId}`,
    "  environment: dev",
    "  secret-path: /",
    "",
  ].join("\n");
  await writeFile(join(root, PROJECT_FILE), text);
}

export async function readProjectFile(root: string): Promise<ProjectFile | null> {
  let text: string;
  try {
    text = await readFile(join(root, PROJECT_FILE), "utf8");
  } catch {
    return null;
  }
  const projectId = /^\s*project-id:\s*(\S+)\s*$/m.exec(text)?.[1];
  const domain = /^\s*domain:\s*(\S+)\s*$/m.exec(text)?.[1] ?? INFISICAL_REGIONS.us;
  return projectId ? { domain, projectId } : null;
}
