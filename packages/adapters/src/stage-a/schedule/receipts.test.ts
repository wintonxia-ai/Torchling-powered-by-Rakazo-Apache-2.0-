import { createHash } from "node:crypto";
import type { Operation, Ref, Resources, StageATx } from "@rakazo/contracts/stage-a";
import { expect, it } from "vitest";
import type { DispatchServices } from "./execution.js";
import { completeStep, reserveStep } from "./execution.js";
import type { Work } from "./planner.js";
import { planSteps } from "./planner.js";
import { ample, ctx, group, levels5, op, receipt, state, work } from "./samples.js";

async function run(rows: Work[], limits: Resources, dims: Parameters<typeof planSteps>[1]) {
  const plan = planSteps(ctx, dims, rows, limits, state);
  const tx = {} as StageATx,
    signal = new AbortController().signal;
  const settled = new Map<string, { op: Operation; receipt: Ref }>();
  const reserved = new Set<string>();
  const ledger: DispatchServices = {
    authorize: async (c, w) => c.permission.allowed && w.eligible,
    reserve: async (root, operation) => {
      expect(root).toBe(ctx.rootId);
      if (reserved.has(operation.operationId)) throw Error("Double reserve");
      reserved.add(operation.operationId);
      return { id: operation.operationId, rev: "1", digest: operation.digest };
    },
    lock: async (operation) => settled.get(operation.operationId) ?? null,
    settle: async (reservation, usage) => {
      expect(reserved.has(reservation.id)).toBe(true);
      expect(usage.usage.calls).toBe(1);
      return usage.receiptRef;
    },
    remember: async (operation, r) => {
      settled.set(operation.operationId, { op: operation, receipt: r });
    },
  };
  const commands = plan.chosen.map(async (id) => {
    const step = rows.find((w) => w.id === id);
    if (!step) throw Error();
    const operation = {
      ...op,
      operationId: id,
      digest: createHash("sha256").update(JSON.stringify(step)).digest("hex"),
    };
    const value = await reserveStep(ctx, plan, step, operation, tx, ledger, signal);
    if ("code" in value) throw Error();
    const usage = {
      ...receipt,
      operationId: id,
      receiptRef: { ...value, id: `receipt-${id}` },
      usage: step.demand,
    };
    return completeStep(ctx, step, operation, value, usage, tx, ledger, signal);
  });
  const results = await Promise.all(commands);
  expect(settled.size).toBe(results.length);
  expect(reserved.size).toBeLessThanOrEqual(limits.slots);
  return results.map((r) => r.id);
}
it.each(levels5)("RT-02/03/04/05/07 actual receipts at %i", async (d) => {
  const branches = group("branch", 5);
  const paths = branches.concat(
    branches.map((w) => ({ ...w, novel: true, id: `new${w.id}`, target: `new${w.target}` })),
  );
  const real = await run(paths, { ...ample, slots: 4 }, { exploration: d, focus: 25 });
  expect(real.filter((id) => id.includes("new"))).toHaveLength(d / 25);
  expect(await run(branches, ample, { focus: d })).toHaveLength(5 - d / 25);
  expect(await run(group("planning", 5), ample, { action: d })).toHaveLength(5 - d / 25);
  expect(await run(group("challenge"), ample, { verification: d })).toHaveLength(d / 25);
  expect(await run(group("delegate"), ample, { collaboration: d })).toHaveLength(d / 25);
});
it.each([3, 4])("RT-08 after required work %i extra counted calls", async (left) => {
  const rows = [work("required"), ...group("regression")];
  const receipts = await run(rows, { ...ample, calls: left + 1 }, { caution: 100 });
  expect(receipts).toEqual(rows.slice(0, left + 1).map((w) => `receipt-${w.id}`));
  process.stdout.write(`A3_RECEIPTS ${JSON.stringify({ left, receipts })}\n`);
});
