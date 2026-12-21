import type { PersonalitySixDims, StageATx } from "@rakazo/contracts/stage-a";
import { createFailClosedStageAPorts } from "@rakazo/contracts/stage-a";
import { expect, it, vi } from "vitest";
import { reserveStep } from "./execution.js";
import type { Work } from "./planner.js";
import { neutral, plannedStep, planSteps } from "./planner.js";
import { createSchedulePorts } from "./ports.js";
import { ample, ctx, group, levels5, op, state, work } from "./samples.js";

const signal = new AbortController().signal;
const must = work("must");
const follow = work("follow", "planning", { requires: ["must"] });
const rows = [must, follow, ...group("regression")];

it.each(levels5)(
  "RT-06 repeated task at %i keeps one cumulative quota including queued work",
  async (caution) => {
    const completed: string[] = [],
      occupiedOptionalIds: string[] = [];
    const closed = async (): Promise<never> => {
      throw Error("closed");
    };
    const ports = createSchedulePorts({
      ...createFailClosedStageAPorts(),
      allowed: closed,
      registry: new Map(),
      resolveProof: closed,
      append: closed,
      catalogue: async () => ({
        work: new Map(rows.map((w) => [w.id, w])),
        state: { ...state, phase: "phase1", completed, occupiedOptionalIds },
      }),
    });
    const plan = async () => {
      const snapshot = await ports.planSteps(
        ctx,
        { ...neutral, caution },
        rows.map(({ id, mandatory, requires }) => ({ id, mandatory, requires })),
        { ...ample, slots: 2 },
        signal,
      );
      if ("code" in snapshot) throw Error(snapshot.reason);
      return snapshot.chosen;
    };
    const rounds: string[][] = [];
    for (let i = 0; i < 8; i++) {
      const ids = [...(await plan())];
      rounds.push(ids);
      if (i === 0) expect(ids).toEqual(caution ? ["must", "regression-1"] : ["must"]);
      if (i === 1 && caution === 25) expect(ids).toEqual(["follow"]);
      occupiedOptionalIds.push(...ids.filter((id) => id !== "must"));
      completed.push(...ids);
    }
    expect(completed.filter((id) => id.startsWith("regression"))).toEqual(
      group("regression")
        .slice(0, caution / 25)
        .map((w) => w.id),
    );
    expect(completed.filter((id) => id === "must")).toHaveLength(1);
    expect(completed).toContain("follow");
    expect(rounds.at(-1)).toEqual([]);
    process.stdout.write(`A3_REPLAN ${JSON.stringify({ caution, rounds })}\n`);
  },
);
it("held alias spends one quota, cannot satisfy dependencies or cover a new slot twice", () => {
  const one = work("a", "regression"),
    alias = work("x", "regression", { target: "a" });
  const wait = work("wait", "planning", { requires: ["x"] });
  const all = [one, alias, wait, ...group("regression")];
  const held = { ...state, occupiedOptionalIds: ["a", "x"] };
  expect(planSteps(ctx, { caution: 25 }, all, ample, held).chosen).toEqual([]);
  expect(planSteps(ctx, { caution: 50 }, all, ample, { ...held, completed: ["x"] }).chosen).toEqual(
    ["regression-1", "wait"],
  );
  expect(
    planSteps(ctx, { caution: 25 }, all, ample, { ...state, completed: ["x"] }).chosen,
  ).toEqual(["wait"]);
  expect(() =>
    planSteps(ctx, {}, all, ample, { ...state, occupiedOptionalIds: ["unknown"] }),
  ).toThrow();
});
function serial(work: Work[], dims: Partial<PersonalitySixDims>) {
  const completed: string[] = [];
  for (let i = 0; i < 10; i++) {
    const p = planSteps(ctx, dims, work, ample, { ...state, parallel: false, completed });
    expect(p.chosen.length).toBeLessThanOrEqual(1);
    completed.push(...p.chosen);
  }
  expect(new Set(completed).size).toBe(completed.length);
  return completed;
}
it.each(levels5)("RT-02..07 serial replan stops at the task limit at %i", (d) => {
  const n = d / 25;
  const paths = [
    ...group("branch", 5),
    ...group("branch", 5).map((w) => ({
      ...w,
      id: `new${w.id}`,
      target: `new${w.id}`,
      novel: true,
    })),
  ];
  expect(serial(paths, { focus: d })).toHaveLength(5 - n);
  const chosen = serial(paths, { focus: 25, exploration: d });
  expect(chosen).toHaveLength(4);
  expect(chosen.filter((id) => id.startsWith("new"))).toHaveLength(n);
  expect(serial(group("planning", 7), { action: d })).toHaveLength(5 - n);
  expect(serial(group("challenge"), { verification: d })).toHaveLength(n);
  expect(serial(group("regression", 7), { caution: d })).toHaveLength(n);
  expect(serial(group("delegate"), { collaboration: d })).toHaveLength(n);
});
it("RT-08 binds each chosen ID to the merged maximum at authorization and A2 reserve", async () => {
  const a = work("a"),
    b = work("b", "required", {
      target: "a",
      source: "review",
      demand: {
        ...a.demand,
        costMicros: "8",
        calls: 2,
        tokens: 5,
        elapsedMs: 2000,
        slots: 2,
        steps: 2,
      },
    });
  const other = work("other");
  const p = planSteps(ctx, {}, [b, a, other], ample, state);
  const demand = { ...b.demand, tokens: 10 };
  expect(p.reserved.costMicros).toBe("10");
  const bound = plannedStep(ctx, p, a);
  expect(bound).toMatchObject({ step: { demand }, sources: ["review", "workflow"] });
  const svc = {
    authorize: vi.fn(async () => true),
    reserve: vi.fn(async () => ctx.identity),
    settle: vi.fn(),
    lock: vi.fn(),
    remember: vi.fn(),
  };
  const tx = {} as StageATx;
  const dispatch = (row: Work, plan = p) => reserveStep(ctx, plan, row, op, tx, svc, signal);
  await dispatch(a);
  expect(svc.authorize).toHaveBeenCalledWith(ctx, expect.objectContaining({ demand }), signal);
  expect(svc.reserve).toHaveBeenCalledWith(ctx.rootId, op, demand, tx, signal);
  await dispatch(other);
  expect(svc.reserve).toHaveBeenLastCalledWith(ctx.rootId, op, other.demand, tx, signal);
  for (const row of [
    b,
    { ...a, target: "swapped" },
    { ...a, demand: { ...a.demand, costMicros: "1" } },
    { ...a, proof: "other" },
  ])
    await expect(dispatch(row)).rejects.toThrow("Dispatch refused");
  await expect(dispatch(a, structuredClone(p))).rejects.toThrow("Dispatch refused");
  expect(svc.reserve).toHaveBeenCalledTimes(2);
  const pair = planSteps(ctx, {}, [a, b], ample, state);
  expect(pair.reserved.costMicros).toBe("8");
  await dispatch(a, pair);
  expect(svc.reserve).toHaveBeenLastCalledWith(ctx.rootId, op, demand, tx, signal);
  process.stdout.write(
    `A3_BOUND ${JSON.stringify({
      a: a.demand,
      b: b.demand,
      reserved: pair.reserved,
      actual: svc.reserve.mock.lastCall?.at(2),
      sources: bound.sources,
    })}\n`,
  );
});
