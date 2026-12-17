// The Provision step's engine (docs/adr/0047): a list of ensure-steps, each checked read-only, then
// applied in order. Gated steps wait for an approval of their exact terms; steps waiting on a person
// never stop the rest. Running it twice changes nothing the second time.

export type StepKind = "agent" | "assisted" | "human";

/** An approval question in the owner's words; `id` carries the terms, so changed terms ask again. */
export interface Gate {
  id: string;
  ask: string;
}

export type StepCheck =
  | { state: "done"; detail: string }
  | { state: "todo"; detail: string; gate?: Gate }
  /** On the owner or a third party: what to do, exactly. */
  | { state: "waiting"; detail: string; link?: string };

export interface ProvisionStep<C> {
  id: string;
  title: string;
  kind: StepKind;
  after: string[];
  check(ctx: C): Promise<StepCheck>;
  /** Makes the change the last check described; returns one audit line (no secret values). */
  apply(ctx: C): Promise<string>;
}

export type PlanState = "done" | "todo" | "approval" | "waiting" | "blocked" | "failed";

export interface PlanEntry {
  id: string;
  title: string;
  kind: StepKind;
  state: PlanState;
  detail: string;
  gate?: Gate | undefined;
  link?: string | undefined;
}

/** A problem the owner can act on, in one plain sentence. */
export class ProvisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProvisionError";
  }
}

function blockedBy<C>(
  step: ProvisionStep<C>,
  done: ReadonlySet<string>,
  titles: Map<string, string>,
) {
  const first = step.after.find((id) => !done.has(id));
  return first === undefined ? null : `Waits for: ${titles.get(first) ?? first}.`;
}

function entry<C>(
  step: ProvisionStep<C>,
  check: StepCheck,
  approved: ReadonlySet<string>,
): PlanEntry {
  const base = { id: step.id, title: step.title, kind: step.kind, detail: check.detail };
  if (check.state === "waiting") {
    return { ...base, state: "waiting", ...(check.link ? { link: check.link } : {}) };
  }
  if (check.state === "todo" && check.gate && !approved.has(check.gate.id)) {
    return { ...base, state: "approval", gate: check.gate };
  }
  return { ...base, state: check.state };
}

async function safeCheck<C>(step: ProvisionStep<C>, ctx: C): Promise<StepCheck | Error> {
  try {
    return await step.check(ctx);
  } catch (error) {
    if (error instanceof ProvisionError) return error;
    throw error;
  }
}

/** What exists and what would change. Read-only. */
export async function plan<C>(steps: ProvisionStep<C>[], ctx: C): Promise<PlanEntry[]> {
  const titles = new Map(steps.map((s) => [s.id, s.title]));
  const done = new Set<string>();
  const out: PlanEntry[] = [];
  for (const step of steps) {
    const blocked = blockedBy(step, done, titles);
    if (blocked) {
      out.push({
        id: step.id,
        title: step.title,
        kind: step.kind,
        state: "blocked",
        detail: blocked,
      });
      continue;
    }
    const check = await safeCheck(step, ctx);
    if (check instanceof Error) {
      out.push({
        id: step.id,
        title: step.title,
        kind: step.kind,
        state: "failed",
        detail: check.message,
      });
      continue;
    }
    if (check.state === "done") done.add(step.id);
    out.push(entry(step, check, new Set()));
  }
  return out;
}

export interface ApplyOptions {
  /** Gate ids the owner approved for this run. */
  approved?: readonly string[];
  /** Each change as it's made, and what's being done, for a progress line. */
  onProgress?: (text: string) => void;
  /** One line per change made (the audit log). */
  audit?: (line: string) => Promise<void>;
}

/** Applies every step that can go ahead, then returns the plan as it now stands. */
export async function apply<C>(
  steps: ProvisionStep<C>[],
  ctx: C,
  options: ApplyOptions = {},
): Promise<{ plan: PlanEntry[]; changed: string[] }> {
  const approved = new Set(options.approved ?? []);
  const titles = new Map(steps.map((s) => [s.id, s.title]));
  const done = new Set<string>();
  const out: PlanEntry[] = [];
  const changed: string[] = [];
  for (const step of steps) {
    const blocked = blockedBy(step, done, titles);
    if (blocked) {
      out.push({
        id: step.id,
        title: step.title,
        kind: step.kind,
        state: "blocked",
        detail: blocked,
      });
      continue;
    }
    options.onProgress?.(`Checking: ${step.title}`);
    let check = await safeCheck(step, ctx);
    const todo = !(check instanceof Error) && check.state === "todo" ? check : null;
    const canApply = todo !== null && (!todo.gate || approved.has(todo.gate.id));
    if (todo && canApply) {
      options.onProgress?.(`${step.title}: ${todo.detail}`);
      try {
        const line = await step.apply(ctx);
        changed.push(line);
        await options.audit?.(`${step.id}: ${line}`);
        options.onProgress?.(line);
      } catch (error) {
        if (!(error instanceof ProvisionError)) throw error;
        out.push({
          id: step.id,
          title: step.title,
          kind: step.kind,
          state: "failed",
          detail: error.message,
        });
        continue;
      }
      check = await safeCheck(step, ctx);
    }
    if (check instanceof Error) {
      out.push({
        id: step.id,
        title: step.title,
        kind: step.kind,
        state: "failed",
        detail: check.message,
      });
      continue;
    }
    if (check.state === "done") done.add(step.id);
    // An approval is used once: what's still to do after applying asks again.
    out.push(entry(step, check, canApply ? new Set() : approved));
  }
  return { plan: out, changed };
}
