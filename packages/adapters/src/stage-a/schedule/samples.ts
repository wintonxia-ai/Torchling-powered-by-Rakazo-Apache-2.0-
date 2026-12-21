import type { Operation, Resources, UsageReceipt } from "@rakazo/contracts/stage-a";
import { multiPositionAfterTool as example } from "@rakazo/contracts/stage-a/fixtures";
import type { PlanState, Work } from "./planner.js";
export const ctx = example.after;
export const levels5 = [0, 25, 50, 75, 100] as const;
export const state: PlanState = {
  revision: "3",
  deadline: "2026-12-17T00:00:00Z",
  evidence: ctx.requiredEvidence,
  covered: [],
  completed: [],
  prepared: false,
  parallel: true,
  observable: true,
  phase: "M2",
};
export const ample: Resources = {
  steps: 20,
  tokens: 2000,
  calls: 20,
  slots: 20,
  elapsedMs: 20000,
  costMicros: "200",
  currency: "CNY",
};
export function work(
  id: string,
  kind: Work["kind"] = "required",
  overrides: Partial<Work> = {},
): Work {
  return {
    id,
    requires: [],
    mandatory: kind === "required",
    kind,
    action: "verify",
    target: id,
    proof: "receipt",
    source: "workflow",
    demand: {
      tokens: 10,
      costMicros: "2",
      currency: "CNY",
      calls: 1,
      steps: 1,
      slots: 1,
      elapsedMs: 1000,
    },
    priority: 1,
    order: 1,
    eligible: true,
    cases: [id],
    ...overrides,
  };
}
export const group = (kind: Work["kind"], count = 4) =>
  Array.from({ length: count }, (_, i) => work(`${kind}-${i + 1}`, kind, { assignee: `peer${i}` }));
export const op: Operation = {
  orgId: ctx.scope.orgId,
  actor: ctx.scope.userId,
  rootId: ctx.rootId,
  action: "verify",
  operationId: "op",
  digest: "a".repeat(64),
};
export const receipt: UsageReceipt = {
  v: 1,
  operationId: op.operationId,
  rootId: ctx.rootId,
  status: "confirmed",
  receiptRef: ctx.identity,
  usage: example.snapshot.actual,
};
