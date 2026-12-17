// The Provision step's server side (docs/adr/0047): Check runs every step's read-only check;
// Set up applies in the background (servers take minutes) while the page polls for progress.
// Gates go ahead only with the owner's approval of their exact terms. Keys stay in this process.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { provision, type PlanEntry, type ProvisionOptions } from "@chainsaw/cli/provision";
import type { ProvisionStatus } from "../shared/api.ts";
import { readConfig } from "./config-file.ts";
import type { KeysStep } from "./keys.ts";

/** The last plan, for the step's done check without network. Git-ignored; no secrets in it. */
export const PROVISION_FILE = ".chainsaw/provision.json";

const entrySchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.enum(["agent", "assisted", "human"]),
  state: z.enum(["done", "todo", "approval", "waiting", "blocked", "failed"]),
  detail: z.string(),
  gate: z.object({ id: z.string(), ask: z.string() }).optional(),
  link: z.string().optional(),
});
const savedSchema = z.object({ checkedAt: z.string(), plan: z.array(entrySchema) });

async function readSaved(root: string): Promise<z.infer<typeof savedSchema> | null> {
  try {
    return savedSchema.parse(JSON.parse(await readFile(join(root, PROVISION_FILE), "utf8")));
  } catch {
    return null;
  }
}

/** Done once the last check found every step done. */
export async function provisionReasons(root: string): Promise<string[]> {
  const saved = await readSaved(root);
  if (!saved) return ["Press Check to see what will be set up in your accounts."];
  // What needs the owner, in full; the rest (shown on the page) as a count.
  const yours = saved.plan.filter((e) => ["approval", "waiting", "failed"].includes(e.state));
  const rest = saved.plan.filter((e) => e.state !== "done").length - yours.length;
  return [
    ...yours.map((e) =>
      e.state === "approval" ? `${e.title}: waiting for your OK below.` : `${e.title}: ${e.detail}`,
    ),
    ...(rest > 0 ? [`${String(rest)} more step${rest === 1 ? "" : "s"} to go: press Set up.`] : []),
  ];
}

export type ProvisionStepOptions = Pick<ProvisionOptions, "fetch" | "ssh" | "waits">;

export class ProvisionStep {
  private readonly root: string;
  private readonly keys: Pick<KeysStep, "keysService">;
  private readonly options: ProvisionStepOptions;
  private running: Promise<void> | null = null;
  private progress: string[] = [];
  private changed: string[] = [];
  private problem: string | null = null;

  constructor(
    root: string,
    keys: Pick<KeysStep, "keysService">,
    options: ProvisionStepOptions = {},
  ) {
    this.root = root;
    this.keys = keys;
    this.options = options;
  }

  async status(): Promise<ProvisionStatus> {
    const saved = await readSaved(this.root);
    return {
      running: this.running !== null,
      progress: this.progress.slice(-8),
      changed: this.changed,
      problem: this.problem,
      checkedAt: saved?.checkedAt ?? null,
      plan: saved?.plan ?? [],
    };
  }

  private async save(plan: PlanEntry[]): Promise<void> {
    const file = join(this.root, PROVISION_FILE);
    await mkdir(dirname(file), { recursive: true });
    const saved = { checkedAt: new Date().toISOString(), plan };
    await writeFile(file, `${JSON.stringify(saved, null, 2)}\n`);
  }

  private async run(apply: boolean, approved: string[]): Promise<void> {
    const config = await readConfig(this.root);
    if (!config.ok) throw new Error("Save the Details step first.");
    const result = await provision(await this.keys.keysService(), config.config, {
      ...this.options,
      apply,
      approved,
      onProgress: (text) => {
        this.progress.push(text);
      },
    });
    this.changed = result.changed;
    await this.save(result.plan);
  }

  /** Runs every check now (a few seconds); nothing changes. */
  async check(): Promise<ProvisionStatus> {
    if (!this.running) {
      this.problem = null;
      this.changed = [];
      await this.run(false, []).catch((error: unknown) => {
        this.problem = error instanceof Error ? error.message : String(error);
      });
    }
    return this.status();
  }

  /** Starts setting up in the background; the page polls status() for progress. */
  async start(approved: string[]): Promise<ProvisionStatus> {
    if (!this.running) {
      this.progress = [];
      this.changed = [];
      this.problem = null;
      this.running = this.run(true, approved)
        .catch((error: unknown) => {
          this.problem = error instanceof Error ? error.message : String(error);
        })
        .finally(() => {
          this.running = null;
        });
    }
    return this.status();
  }

  /** For tests: wait for a background run to finish. */
  async settled(): Promise<void> {
    await this.running;
  }
}
