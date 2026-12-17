// The Assistant's local server: API, UI and terminal WebSockets on one 127.0.0.1 port.
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import {
  chooseAgentSchema,
  createRepoSchema,
  createTerminalSchema,
  detailsUpdateSchema,
  linkRepoSchema,
  renameTerminalSchema,
  terminalClientMessageSchema,
  typeTextSchema,
  searchExportSchema,
  LOOK_PREVIEWS,
  saveColoursSchema,
  saveIconSchema,
  searchKeySchema,
  SEARCH_PART,
  accountHaveSchema,
  moveStoreSchema,
  resolveConflictSchema,
  restoreLockSchema,
  saveKeySchema,
  saveServersSchema,
  startProvisionSchema,
  type AgentsResponse,
  type IdeaResponse,
  type RepoActionResponse,
  type RunResponse,
  type TerminalsResponse,
} from "../shared/api.ts";
import { agentCommand, chosenAgent, installedAgents } from "./agents.ts";
import { readConfig, saveDetails } from "./config-file.ts";
import { TEMPLATE_REPO } from "@chainsaw/config/app";
import { checkDomain, type Fetch } from "./domain.ts";
import { createRepo, ghCli, githubStatus, linkRepo, RepoError, type GitHubCli } from "./github.ts";
import { DEFAULT_PORTS, parts } from "./parts.ts";
import { devTunnelDeps } from "./tunnel.ts";
import { Runner, type PartSpec } from "./run.ts";
import { ExportFileError, KeyFileError, SearchConsoleStep } from "./search-console.ts";
import type { ClientOptions } from "@chainsaw/cli/search-console";
import { KeysStep, type KeysOptions } from "./keys.ts";
import { ServersStep } from "./servers.ts";
import { ProvisionStep, type ProvisionStepOptions } from "./provision.ts";
import { LookStep } from "./look.ts";
import { APP_IMAGES } from "@chainsaw/cli/look";
import { checkRequest, guard } from "./security.ts";
import { readState, updateState } from "./state.ts";
import { ideaPrompt, STEPS, stepStatuses } from "./steps.ts";
import type { Multiplexer } from "./terminals/multiplexer.ts";

export interface AssistantOptions {
  /** The app's repo root (where chainsaw.config.ts lives). */
  root: string;
  port: number;
  token: string;
  multiplexer: Multiplexer;
  /** Serve the UI through Vite (off in API tests). No HMR socket: restart to pick up UI edits. */
  ui?: boolean;
  fetch?: Fetch;
  path?: string;
  /** The GitHub CLI (tests pass a fake). */
  github?: GitHubCli;
  /** The chainsaw template's `owner/name` (tests override it). */
  templateRepo?: string;
  /** The Run step's parts (tests pass stand-ins). */
  parts?: PartSpec[];
  /** How the Search terms step reaches Google (tests pass a fake fetch and token). */
  searchConsole?: ClientOptions;
  /** How the Keys step reaches Infisical and the key services, and where it keeps the identity. */
  keys?: KeysOptions;
  /** How the Provision step reaches the services and servers (tests pass stand-ins). */
  provision?: ProvisionStepOptions;
}

export interface RunningAssistant {
  server: Server;
  url: string;
  close(): Promise<void>;
}

const UI_ROOT = fileURLToPath(new URL("..", import.meta.url));
const ATTACH_PATH = /^\/api\/terminals\/([a-z0-9-]+)\/attach$/;

type Handler = (req: Request, res: Response) => Promise<unknown>;
/** Express 5 forwards rejected promises; this also turns bad input into a 400. */
function route(handler: Handler) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch((error: unknown) => {
      if (error instanceof z.ZodError) {
        res.status(400).json({ ok: false, error: "Invalid request.", issues: error.issues });
        return;
      }
      next(error);
    });
  };
}

function param(req: Request, name: string): string {
  const value = req.params[name];
  if (typeof value !== "string") throw new Error(`missing :${name}`);
  return value;
}

export async function startAssistant(options: AssistantOptions): Promise<RunningAssistant> {
  const { root, multiplexer } = options;
  const github = {
    cli: options.github ?? ghCli(),
    templateRepo: options.templateRepo ?? TEMPLATE_REPO,
  };
  const keys = new KeysStep(root, options.keys);
  // The phone card's tunnel restarts the app's dev servers through this runner (called later).
  const control = {
    restart: (id: string): Promise<void> => runner.restart(id),
    running: (id: string): boolean => runner.running(id),
  };
  const runner: Runner = new Runner(
    root,
    options.parts ?? parts(root, devTunnelDeps(root, keys, control, options.keys?.fetch)),
    DEFAULT_PORTS,
  );
  const app = express();
  const server = createServer(app);

  const search = new SearchConsoleStep(root, options.searchConsole);
  const servers = new ServersStep(
    root,
    keys,
    options.keys?.fetch ? { fetch: options.keys.fetch } : {},
  );

  const provisioning = new ProvisionStep(root, keys, {
    ...(options.keys?.fetch ? { fetch: options.keys.fetch } : {}),
    ...options.provision,
  });

  app.disable("x-powered-by");
  app.use(guard({ port: options.port, token: options.token }));
  // A Search Console export can be a few MB; everything else stays under 100 KB.
  app.put(
    "/api/search-console/export",
    express.json({ limit: "8mb" }),
    route(async (req, res) => {
      const { name, base64 } = searchExportSchema.parse(req.body);
      try {
        await search.saveExport(name, new Uint8Array(Buffer.from(base64, "base64")));
      } catch (error) {
        if (!(error instanceof ExportFileError)) throw error;
        res.status(400).json({ ok: false, error: error.message });
        return;
      }
      const result = await runner.act(SEARCH_PART, "fromCsv");
      res.status(result.ok ? 202 : 409).json(result);
    }),
  );
  const look = new LookStep(root);
  // The app's icon picture: up to a few MB, like the export above.
  app.put(
    "/api/look/icon",
    express.json({ limit: "8mb" }),
    route(async (req, res) => {
      const { base64 } = saveIconSchema.parse(req.body);
      const result = await look.saveIcon(new Uint8Array(Buffer.from(base64, "base64")));
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );
  app.use(express.json({ limit: "100kb" }));

  // Look step (docs/adr/0045)
  app.get(
    "/api/look",
    route(async (_req, res) => res.json(await look.status())),
  );
  app.put(
    "/api/look/colours",
    route(async (req, res) => {
      const result = await look.saveColours(saveColoursSchema.parse(req.body));
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );
  app.get("/api/look/preview/:name", (req, res) => {
    const name = LOOK_PREVIEWS.find((n) => n === req.params.name);
    if (!name) {
      res.status(404).end();
      return;
    }
    res.set("cache-control", "no-store");
    res.sendFile(join(root, APP_IMAGES, name), (error) => {
      if (error && !res.headersSent) res.status(404).end();
    });
  });

  // Search terms (docs/adr/0038)
  app.get(
    "/api/search-console",
    route(async (req, res) => res.json(await search.status(req.query.check === "1"))),
  );
  app.put(
    "/api/search-console/key",
    route(async (req, res) => {
      const parsed = searchKeySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: new KeyFileError("too-big").message });
        return;
      }
      try {
        res.json(await search.saveKey(parsed.data.contents));
      } catch (error) {
        if (!(error instanceof KeyFileError)) throw error;
        res.status(400).json({ ok: false, error: error.message });
      }
    }),
  );
  app.delete(
    "/api/search-console/key",
    route(async (_req, res) => {
      await search.forgetKey();
      res.status(204).end();
    }),
  );

  // Accounts and Keys (docs/adr/0039)
  app.get(
    "/api/accounts",
    route(async (_req, res) => res.json(await keys.accounts())),
  );
  app.put(
    "/api/accounts/:id",
    route(async (req, res) => {
      const { have } = accountHaveSchema.parse(req.body);
      res.json(await keys.setHave(param(req, "id"), have));
    }),
  );
  app.get(
    "/api/keys",
    route(async (_req, res) => {
      const config = await readConfig(root);
      if (!config.ok) {
        res.status(409).json({ ok: false, error: "Save the Details step first." });
        return;
      }
      res.json(await keys.status());
    }),
  );
  const keyAction = (res: Response, result: Awaited<ReturnType<KeysStep["checkAll"]>>) =>
    res.status(result.ok ? 200 : 422).json(result);
  app.post(
    "/api/keys/lock",
    route(async (_req, res) => {
      const result = await keys.createLock();
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );
  app.put(
    "/api/keys/lock",
    route(async (req, res) => {
      const { recoveryKey } = restoreLockSchema.parse(req.body);
      keyAction(res, await keys.restoreLock(recoveryKey));
    }),
  );
  app.put(
    "/api/keys/store",
    route(async (req, res) => {
      const { target } = moveStoreSchema.parse(req.body);
      const result = await keys.moveStore(target);
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );
  app.put(
    "/api/keys/conflict",
    route(async (req, res) => {
      const { name, keep } = resolveConflictSchema.parse(req.body);
      keyAction(res, await keys.resolveConflict(name, keep));
    }),
  );
  app.post(
    "/api/keys/lock/reveal",
    route(async (_req, res) => {
      const result = await keys.revealRecovery();
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );
  app.put(
    "/api/keys/lock/recovery-saved",
    route(async (_req, res) => keyAction(res, await keys.confirmRecovery())),
  );
  app.post(
    "/api/keys/check",
    route(async (_req, res) => keyAction(res, await keys.checkAll())),
  );
  app.put(
    "/api/keys/:id",
    route(async (req, res) => {
      const { values } = saveKeySchema.parse(req.body);
      keyAction(res, await keys.save(param(req, "id"), values));
    }),
  );

  // Servers (docs/adr/0040)
  app.get(
    "/api/servers",
    route(async (req, res) => {
      const config = await readConfig(root);
      if (!config.ok) {
        res.status(409).json({ ok: false, error: "Save the Details step first." });
        return;
      }
      const wanted = typeof req.query.provider === "string" ? req.query.provider : undefined;
      res.json(await servers.status(wanted));
    }),
  );
  app.put(
    "/api/servers",
    route(async (req, res) => {
      const result = await servers.save(saveServersSchema.parse(req.body));
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );

  // Provision (docs/adr/0047)
  app.get(
    "/api/provision",
    route(async (_req, res) => res.json(await provisioning.status())),
  );
  app.post(
    "/api/provision/check",
    route(async (_req, res) => res.json(await provisioning.check())),
  );
  app.post(
    "/api/provision/start",
    route(async (req, res) => {
      const { approved } = startProvisionSchema.parse(req.body);
      res.json(await provisioning.start(approved));
    }),
  );

  // Config and steps
  app.get(
    "/api/config",
    route(async (_req, res) => res.json(await readConfig(root))),
  );
  app.put(
    "/api/config/details",
    route(async (req, res) => {
      const details = detailsUpdateSchema.parse(req.body);
      const before = await readConfig(root);
      const from = before.ok ? before.config.slug : null;
      // Slugs name each app's keys file in the computer's key store (docs/adr/0043).
      if (details.slug !== from) {
        const taken = await keys.slugTaken(details.slug);
        if (taken) {
          res.status(422).json({
            ok: false,
            error: "Fix the highlighted fields.",
            issues: [
              {
                path: "slug",
                message: `Another app on this computer (${taken}) uses this short name: pick another.`,
              },
            ],
          });
          return;
        }
      }
      const result = await saveDetails(root, details);
      if (result.ok && from && from !== details.slug) await keys.renameApp(from, details.slug);
      res.status(result.ok ? 200 : 422).json(result);
    }),
  );
  app.get(
    "/api/steps",
    route(async (_req, res) => {
      const state = await readState(root);
      res.json(
        await stepStatuses(root, await readConfig(root), state.skipped, github.templateRepo, keys),
      );
    }),
  );
  app.put(
    "/api/steps/:id/skipped",
    route(async (req, res) => {
      const id = param(req, "id");
      if (!STEPS.some((s) => s.id === id)) throw new z.ZodError([]);
      const { skipped } = z.object({ skipped: z.boolean() }).parse(req.body);
      await updateState(root, (s) => ({
        ...s,
        skipped: skipped ? [...new Set([...s.skipped, id])] : s.skipped.filter((x) => x !== id),
      }));
      res.status(204).end();
    }),
  );
  app.get(
    "/api/idea",
    route(async (_req, res) => {
      const config = await readConfig(root);
      if (!config.ok) {
        res.status(409).json({ ok: false, error: "Save the Details step first." });
        return;
      }
      const body: IdeaResponse = { prompt: ideaPrompt(config.config) };
      res.json(body);
    }),
  );
  // GitHub (docs/adr/0030)
  const githubNow = async () => {
    const config = await readConfig(root);
    return githubStatus(root, { ...github, suggestedName: config.ok ? config.config.slug : "" });
  };
  const repoAction = async (res: Response, action: () => Promise<void>) => {
    try {
      await action();
    } catch (error) {
      if (!(error instanceof RepoError)) throw error;
      const body: RepoActionResponse = { ok: false, error: error.message };
      res.status(422).json(body);
      return;
    }
    const body: RepoActionResponse = { ok: true, github: await githubNow() };
    res.json(body);
  };
  app.get(
    "/api/github",
    route(async (_req, res) => res.json(await githubNow())),
  );
  app.post(
    "/api/github/create",
    route(async (req, res) => {
      const repo = createRepoSchema.parse(req.body);
      await repoAction(res, () => createRepo(root, repo, github));
    }),
  );
  app.post(
    "/api/github/link",
    route(async (req, res) => {
      const { repo } = linkRepoSchema.parse(req.body);
      await repoAction(res, () => linkRepo(root, repo, github));
    }),
  );

  app.get(
    "/api/domains/:domain",
    route(async (req, res) => res.json(await checkDomain(param(req, "domain"), options.fetch))),
  );

  // Run: each part of the app started, stopped and opened with a button (docs/adr/0037)
  app.get(
    "/api/run",
    route(async (_req, res) => {
      const body: RunResponse = { parts: await runner.statuses() };
      res.json(body);
    }),
  );
  app.post(
    "/api/run/:part/:action",
    route(async (req, res) => {
      const result = await runner.act(param(req, "part"), param(req, "action"));
      res.status(result.ok ? 202 : 409).json(result);
    }),
  );

  // Agents
  const agents = async (): Promise<AgentsResponse> => {
    const installed = await installedAgents(options.path);
    return { installed, chosen: chosenAgent(installed, (await readState(root)).agent) };
  };
  app.get(
    "/api/agents",
    route(async (_req, res) => res.json(await agents())),
  );
  app.put(
    "/api/agents/chosen",
    route(async (req, res) => {
      const { id } = chooseAgentSchema.parse(req.body);
      await updateState(root, (s) => ({ ...s, agent: id }));
      res.json(await agents());
    }),
  );
  app.post(
    "/api/agents/hand-off",
    route(async (req, res) => {
      const body = z
        .object({ prompt: z.string().min(1).max(4000), label: z.string().min(1).max(40) })
        .parse(req.body);
      const { installed, chosen } = await agents();
      const agent = installed.find((a) => a.id === chosen);
      if (!agent) {
        res.status(409).json({ ok: false, error: "No coding agent found on your PATH." });
        return;
      }
      const name = await multiplexer.create(body.label);
      await multiplexer.type(name, agentCommand(agent, body.prompt, multiplexer.shell));
      res.status(201).json({ name });
    }),
  );

  // Terminals
  app.get(
    "/api/terminals",
    route(async (_req, res) => {
      const body: TerminalsResponse = {
        mode: multiplexer.mode,
        program: multiplexer.program,
        installHint: multiplexer.installHint,
        sessions: await multiplexer.list(),
      };
      res.json(body);
    }),
  );
  app.post(
    "/api/terminals",
    route(async (req, res) => {
      const body = createTerminalSchema.parse(req.body);
      const name = await multiplexer.create(body.label);
      if (body.text) await multiplexer.type(name, body.text);
      res.status(201).json({ name });
    }),
  );
  app.post(
    "/api/terminals/:name/type",
    route(async (req, res) => {
      await multiplexer.type(param(req, "name"), typeTextSchema.parse(req.body).text);
      res.status(204).end();
    }),
  );
  app.patch(
    "/api/terminals/:name",
    route(async (req, res) => {
      await multiplexer.rename(param(req, "name"), renameTerminalSchema.parse(req.body).label);
      res.status(204).end();
    }),
  );
  app.delete(
    "/api/terminals/:name",
    route(async (req, res) => {
      await multiplexer.kill(param(req, "name"));
      res.status(204).end();
    }),
  );
  app.use("/api", (_req, res) => {
    res.status(404).json({ ok: false, error: "Not found." });
  });

  // UI
  let closeVite: (() => Promise<void>) | undefined;
  if (options.ui) {
    const { createServer: createVite } = await import("vite");
    const vite = await createVite({
      root: UI_ROOT,
      configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
      appType: "spa",
      server: { middlewareMode: true, hmr: false, ws: false },
    });
    app.use(vite.middlewares);
    closeVite = () => vite.close();
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[assistant]", message);
    res.status(500).json({ ok: false, error: message });
  });

  // Terminal WebSockets: same checks as HTTP, and the Origin is mandatory.
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const match = ATTACH_PATH.exec(url.pathname);
    if (!match) {
      socket.destroy();
      return;
    }
    const verdict = checkRequest(req, { ...options, requireOrigin: true });
    if (!verdict.ok) {
      socket.end(`HTTP/1.1 ${verdict.status} Refused\r\n\r\n`);
      return;
    }
    const size = {
      cols: Number(url.searchParams.get("cols") ?? 120) || 120,
      rows: Number(url.searchParams.get("rows") ?? 32) || 32,
    };
    wss.handleUpgrade(req, socket, head, (ws) => {
      void attachTerminal(ws, multiplexer, match[1] ?? "", size);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      resolve();
    });
  });

  return {
    server,
    url: `http://127.0.0.1:${options.port}/`,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await runner.close();
      await closeVite?.();
      await multiplexer.close();
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
    },
  };
}

async function attachTerminal(
  ws: WebSocket,
  multiplexer: Multiplexer,
  name: string,
  size: { cols: number; rows: number },
): Promise<void> {
  let attachment;
  try {
    attachment = await multiplexer.attach(name, {
      cols: Math.min(Math.max(size.cols, 2), 1000),
      rows: Math.min(Math.max(size.rows, 2), 1000),
    });
  } catch (error) {
    ws.close(4404, error instanceof Error ? error.message.slice(0, 100) : "no such session");
    return;
  }
  const { pty, backlog, detach } = attachment;
  if (backlog) ws.send(backlog);
  pty.onData((data) => {
    if (ws.readyState === ws.OPEN) ws.send(data);
  });
  pty.onExit(() => {
    ws.close(4000, "session ended");
  });
  ws.on("message", (raw, isBinary) => {
    if (isBinary) return;
    const bytes = Array.isArray(raw)
      ? Buffer.concat(raw)
      : Buffer.isBuffer(raw)
        ? raw
        : Buffer.from(new Uint8Array(raw));
    const text = bytes.toString("utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const message = terminalClientMessageSchema.safeParse(parsed);
    if (!message.success) return;
    if (message.data.type === "input") pty.write(message.data.data);
    else pty.resize(message.data.cols, message.data.rows);
  });
  ws.on("close", detach);
}
