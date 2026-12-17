import { describe, expect, it } from "vitest";
import { apply, plan, ProvisionError, type ProvisionStep, type StepCheck } from "./engine.ts";

interface World {
  made: Set<string>;
  waiting: boolean;
}

function step(
  id: string,
  options: { after?: string[]; gate?: string; waits?: boolean; fails?: string } = {},
): ProvisionStep<World> {
  return {
    id,
    title: `The ${id}`,
    kind: "agent",
    after: options.after ?? [],
    check(world): Promise<StepCheck> {
      if (options.fails) return Promise.reject(new ProvisionError(options.fails));
      if (world.made.has(id)) {
        return Promise.resolve(
          options.waits && world.waiting
            ? { state: "waiting", detail: `Change the ${id}.` }
            : { state: "done", detail: `${id} is there.` },
        );
      }
      return Promise.resolve({
        state: "todo",
        detail: `Makes the ${id}.`,
        ...(options.gate ? { gate: { id: options.gate, ask: `Buy the ${id}?` } } : {}),
      });
    },
    apply(world) {
      world.made.add(id);
      return Promise.resolve(`made ${id}`);
    },
  };
}

const world = (): World => ({ made: new Set(), waiting: false });

describe("plan", () => {
  it("checks every step and changes nothing", async () => {
    const w = world();
    const result = await plan([step("zone"), step("server", { after: ["zone"] })], w);
    expect(result.map((e) => [e.id, e.state, e.detail])).toEqual([
      ["zone", "todo", "Makes the zone."],
      ["server", "blocked", "Waits for: The zone."],
    ]);
    expect(w.made.size).toBe(0);
  });

  it("shows a gate as waiting for approval", async () => {
    const [server] = await plan([step("server", { gate: "server:cx33:6.49" })], world());
    expect(server).toMatchObject({ state: "approval", gate: { ask: "Buy the server?" } });
  });

  it("shows a step's own problem without stopping the others", async () => {
    const result = await plan(
      [step("zone", { fails: "Cloudflare said no." }), step("key")],
      world(),
    );
    expect(result.map((e) => [e.state, e.detail])).toEqual([
      ["failed", "Cloudflare said no."],
      ["todo", "Makes the key."],
    ]);
  });
});

describe("apply", () => {
  it("makes what's missing in order, then nothing the second time", async () => {
    const w = world();
    const steps = [step("zone"), step("key"), step("dns", { after: ["zone", "key"] })];
    const audit: string[] = [];
    const first = await apply(steps, w, {
      audit: (line) => Promise.resolve(void audit.push(line)),
    });
    expect(first.changed).toEqual(["made zone", "made key", "made dns"]);
    expect(first.plan.every((e) => e.state === "done")).toBe(true);
    expect(audit).toEqual(["zone: made zone", "key: made key", "dns: made dns"]);
    const second = await apply(steps, w);
    expect(second.changed).toEqual([]);
  });

  it("leaves a gated step alone until its exact terms are approved", async () => {
    const w = world();
    const steps = [step("server", { gate: "server:cx33:6.49" }), step("key")];
    const unapproved = await apply(steps, w);
    expect(unapproved.changed).toEqual(["made key"]);
    expect(unapproved.plan[0]?.state).toBe("approval");
    const stale = await apply(steps, w, { approved: ["server:cx33:5.99"] });
    expect(stale.changed).toEqual([]);
    const approved = await apply(steps, w, { approved: ["server:cx33:6.49"] });
    expect(approved.changed).toEqual(["made server"]);
  });

  it("keeps going past a step waiting on a person, and holds back what comes after it", async () => {
    const w = { ...world(), waiting: true };
    const steps = [step("zone", { waits: true }), step("key"), step("dns", { after: ["zone"] })];
    const result = await apply(steps, w);
    expect(result.changed).toEqual(["made zone", "made key"]);
    expect(result.plan.map((e) => e.state)).toEqual(["waiting", "done", "blocked"]);
  });

  it("records a step's failure and carries on", async () => {
    const failing: ProvisionStep<World> = {
      ...step("server"),
      apply: () => Promise.reject(new ProvisionError("Hetzner has no cx33 left in nbg1.")),
    };
    const result = await apply([failing, step("key")], world());
    expect(result.plan.map((e) => [e.state, e.detail])).toEqual([
      ["failed", "Hetzner has no cx33 left in nbg1."],
      ["done", "key is there."],
    ]);
  });
});
