import type { Operation, Ref, StageATx } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as example } from "@rakazo/contracts/stage-a/fixtures";
import { expect, it, vi } from "vitest";
import type { DispatchServices } from "./execution.js";
import { completeStep, deliveryChain, reserveStep } from "./execution.js";
import { levels, neutral, planSteps } from "./planner.js";
import { ample, ctx, group, levels5, op, receipt, state, work } from "./samples.js";

const tx = {} as StageATx,
  signal = new AbortController().signal;
function services() {
  let entry: { op: Operation; receipt: Ref } | null = null;
  return {
    authorize: vi.fn(async () => true),
    reserve: vi.fn(async () => ctx.identity),
    settle: vi.fn(async () => ctx.identity),
    lock: async () => entry,
    remember: vi.fn(async (op: Operation, receipt: Ref) => {
      entry = { op, receipt };
    }),
  } satisfies DispatchServices;
}
it("merges mandatory sources, rewrites aliases, stays stable under permutations", () => {
  const a = work("a"),
    b = work("b", "required", { target: "a", source: "review" }),
    c = work("c", "branch", { requires: ["b"] });
  const p = planSteps(ctx, {}, [b, c, a], ample, state);
  expect(p).toEqual(planSteps(ctx, {}, [a, b, c], ample, state));
  expect(p.candidates).toEqual([
    { id: "a", mandatory: true, requires: [] },
    { id: "c", mandatory: false, requires: ["a"] },
  ]);
  expect(p.chosen).toEqual(["a"]);
  expect(p.limits[0]).toContain('["review","workflow"]');
  expect(p.personality).toEqual(neutral);
});
it("pauses three-hop cycles, their descendants and contradictions but preserves independent obligations", () => {
  const rows = ["b", "c", "a", "a"].map((dep, i) =>
    work("abcd"[i] ?? "", "required", { requires: [dep] }),
  );
  const p = planSteps(
    ctx,
    {},
    [...rows, work("x", "required", { conflicts: ["y"] }), work("y"), work("z")],
    ample,
    state,
  );
  expect(p.chosen).toEqual(["z"]);
  expect(p.skipped.filter((r) => r.reason.includes("成环"))).toHaveLength(4);
  expect(p.skipped.filter((r) => r.reason.includes("冲突"))).toHaveLength(2);
});
it("promotes mandatory prerequisites, rejects a self-loop and dangling references", () => {
  const p = planSteps(
    ctx,
    { caution: 0 },
    [
      work("u", "regression"),
      work("v", "required", { requires: ["u"] }),
      work("x", "required", { requires: ["x"] }),
      work("z", "required", { requires: ["no"] }),
    ],
    ample,
    state,
  );
  expect(p.chosen).toEqual(["u"]);
  expect(p.candidates.find((r) => r.id === "u")?.mandatory).toBe(true);
  expect(p.skipped).toHaveLength(3);
});
const branches = [
  ...group("branch", 5),
  ...group("branch", 5).map((w) => ({ ...w, id: `new${w.id}`, target: `new${w.id}`, novel: true })),
];
it.each(levels5)("RT-02/03/04/05 exploration, focus, action, verification at %i", (d) => {
  const i = d / 25;
  const p = planSteps(ctx, { focus: 25, exploration: d }, branches, { ...ample, slots: 4 }, state);
  expect(p.chosen.filter((s) => s.startsWith("new"))).toHaveLength(i);
  expect(planSteps(ctx, { focus: d }, branches, ample, state).chosen).toHaveLength(5 - i);
  const planning = [work("must"), ...group("planning", 5)];
  expect(planSteps(ctx, { action: d }, planning, ample, state).chosen).toHaveLength(6 - i);
  expect(
    planSteps(ctx, { action: d }, planning, ample, { ...state, prepared: true }).chosen,
  ).toEqual(["must"]);
  expect(planSteps(ctx, { verification: d }, group("challenge"), ample, state).chosen).toHaveLength(
    i,
  );
});
it("RT-02/03 maturity tie, scarce slots and restricted paths", () => {
  expect(planSteps(ctx, { focus: 100 }, branches, ample, state).chosen).toEqual(["branch-1"]);
  expect(planSteps(ctx, { focus: 0 }, branches, { ...ample, slots: 2 }, state).chosen).toHaveLength(
    2,
  );
  expect(
    planSteps(ctx, { exploration: 100 }, group("branch"), ample, state).limits.join(),
  ).toContain("候选不足");
});
it("RT-05 ceil and rank after removing compulsory evidence", () => {
  const rows = [
    work("must"),
    work("a", "challenge", { impact: 2 }),
    work("z", "challenge", { impact: 2, gap: 1 }),
    work("b", "challenge", { gap: 5 }),
  ];
  expect(planSteps(ctx, { verification: 25 }, rows, ample, state).chosen).toEqual(["must", "z"]);
});
it("RT-06 avoids repeating mandatory and previously covered cases", () => {
  const p = planSteps(
    ctx,
    { caution: 100 },
    [work("must"), ...group("regression"), work("dup", "regression", { cases: ["must"] })],
    ample,
    { ...state, covered: ["regression-1"] },
  );
  expect(p.chosen).toEqual(["must", "regression-2", "regression-3", "regression-4"]);
});
it("RT-07 floor, authorizes at dispatch and after withdrawal creates no new reservation", async () => {
  const rows = group("delegate");
  const p = planSteps(ctx, { collaboration: 25 }, rows, ample, state),
    w = rows[0];
  if (!w) throw Error();
  expect(p.chosen).toEqual([w.id]);
  const svc = services();
  const run = () => reserveStep(ctx, p, w, op, tx, svc, signal);
  svc.authorize.mockResolvedValue(false);
  await expect(run()).rejects.toThrow();
  expect(svc.reserve).not.toHaveBeenCalled();
  svc.authorize.mockResolvedValue(true);
  expect(await run()).toEqual(ctx.identity);
  svc.authorize.mockResolvedValue(false);
  await expect(run()).rejects.toThrow();
  expect(svc.reserve).toHaveBeenCalledTimes(1);
  expect(planSteps(ctx, { collaboration: 25 }, rows.slice(1), ample, state).chosen).toHaveLength(0);
  expect(
    planSteps({ ...ctx, ancestors: ["a", "b", "c"] }, { collaboration: 100 }, rows, ample, state)
      .chosen,
  ).toEqual([]);
});
it.each(["calls", "costMicros", "elapsedMs", "slots", "tokens", "steps"] as const)(
  "RT-08 %s independently stops at 3/4 after mandatory",
  (axis) => {
    const must = work("must");
    for (const available of [3, 4]) {
      const n = (available + 1) * Number(must.demand[axis]);
      const p = planSteps(
        ctx,
        { caution: 100 },
        [must, ...group("regression")],
        { ...ample, [axis]: axis === "costMicros" ? String(n) : n },
        state,
      );
      expect(p.chosen).toHaveLength(1 + available);
      expect(Number(p.reserved[axis])).toBe(n);
      expect(p.limits.join()).toContain('"extra":4');
      if (available === 3) expect(p.skipped[0]?.reason).toContain(axis);
    }
  },
);
it("RT-09 all high never borrows for mandatory work", () => {
  const p = planSteps(
    ctx,
    {
      exploration: 100,
      focus: 100,
      action: 100,
      verification: 100,
      caution: 100,
      collaboration: 100,
    },
    [work("must"), ...group("regression")],
    { ...ample, costMicros: "1" },
    state,
  );
  expect(p.chosen).toEqual([]);
  expect(p.skipped[0]?.reason).toContain("costMicros 缺口 1");
});
it("RT-11/15 rollback evidence blocks, then permits reverse lookup", () => {
  const review = {
    ...example.review,
    constraints: [
      {
        id: "rollback",
        requirement: "数据库回滚",
        passWhen: "恢复一致",
        evidenceKind: "rollbackReceipt",
      },
    ],
  };
  const chain = (ok: boolean) =>
    deliveryChain(
      ctx.identity,
      ctx,
      review,
      planSteps(ctx, {}, [work("must")], ample, {
        ...state,
        evidence: ok ? ctx.requiredEvidence : [],
      }),
      new Map([["must", ctx.identity]]),
      new Map([["rollback", ctx.requiredEvidence[0] ?? ctx.identity]]),
    );
  expect(() => chain(false)).toThrow("必要证据");
  expect(chain(true)).toMatchObject({
    appointment: ctx.position?.appointment,
    review,
    criteria: ctx.criteria,
    personalityRevision: "3",
    ceilings: ample,
    evidence: ctx.requiredEvidence,
    steps: [{ id: "must" }],
  });
});
it("RT-13 serial ceiling and unknown external request", () => {
  const p = planSteps(ctx, { caution: 100 }, group("regression"), ample, {
    ...state,
    parallel: false,
    observable: false,
  });
  expect(p.chosen).toHaveLength(1);
  expect(p.limits).toContain("内部请求未验证");
  expect(p.actual.costMicros).toBeNull();
});
it("RT-14 repeated completion reuses the first settlement and rejects drift, unknowns remain reserved", async () => {
  const svc = services();
  const done = (operation = op) =>
    completeStep(ctx, work("must"), operation, ctx.identity, receipt, tx, svc, signal);
  await expect(
    completeStep(
      ctx,
      work("must"),
      op,
      ctx.identity,
      { ...receipt, status: "unknown" },
      tx,
      svc,
      signal,
    ),
  ).rejects.toThrow("待对账");
  expect(svc.settle).not.toHaveBeenCalled();
  expect(await done()).toEqual(await done());
  expect(svc.settle).toHaveBeenCalledTimes(1);
  expect(svc.remember).toHaveBeenCalledTimes(1);
  await expect(done({ ...op, digest: "b".repeat(64) })).rejects.toThrow();
});
it("Phase 1 leaves pending dimensions neutral and rejects illegal fields", () => {
  expect(
    planSteps(ctx, { focus: 100 }, branches, ample, { ...state, phase: "phase1" }).chosen,
  ).toHaveLength(3);
  expect(() => levels(JSON.parse('{"focus":1}'))).toThrow();
});
