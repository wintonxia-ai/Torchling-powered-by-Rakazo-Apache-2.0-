import type {
  A2Ports,
  ExecutionContext,
  IntentReviewDecision,
  Operation,
  Ref,
  RuntimeSnapshot,
  StageATx,
  UsageReceipt,
} from "@rakazo/contracts/stage-a";
import {
  OperationSchema,
  OperationTransitionSchema,
  ResourcesSchema,
  RuntimeSnapshotSchema,
  sameRef,
  UsageReceiptSchema,
} from "@rakazo/contracts/stage-a";
import type { Work } from "./planner.js";
import { plannedStep } from "./planner.js";

// Services lock the operation key inside tx and persist the resulting receipt there.
// A3 never updates a balance or settles an unknown cost.
export interface DispatchServices extends Pick<A2Ports, "reserve" | "settle"> {
  authorize: (ctx: ExecutionContext, step: Work, signal: AbortSignal) => Promise<boolean>;
  lock: (op: Operation, tx: StageATx) => Promise<{ op: Operation; receipt: Ref } | null>;
  remember: (op: Operation, receipt: Ref, tx: StageATx) => Promise<void>;
}
export async function reserveStep(
  ctx: ExecutionContext,
  plan: RuntimeSnapshot,
  input: Work,
  op: Operation,
  tx: StageATx,
  services: DispatchServices,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  OperationSchema.parse(op);
  const { step } = plannedStep(ctx, plan, input);
  const demand = ResourcesSchema.parse(step.demand);
  if (
    !ctx.permission.allowed ||
    !step.eligible ||
    (step.kind === "delegate" &&
      (!step.assignee ||
        ctx.ancestors.length >= 3 ||
        ctx.ancestors.includes(step.assignee) ||
        step.assignee === ctx.scope.botId)) ||
    plan.trace.runId !== ctx.trace.runId ||
    plan.trace.inferenceId !== ctx.trace.inferenceId ||
    !plan.chosen.includes(step.id) ||
    op.rootId !== ctx.rootId ||
    op.orgId !== ctx.scope.orgId ||
    op.actor !== ctx.scope.userId ||
    op.action !== step.action ||
    !(await services.authorize(ctx, step, signal))
  )
    throw Error("Dispatch refused");
  signal.throwIfAborted();
  return services.reserve(ctx.rootId, op, demand, tx, signal);
}
export async function completeStep(
  ctx: ExecutionContext,
  step: Work,
  op: Operation,
  reservation: Ref,
  usage: UsageReceipt,
  tx: StageATx,
  services: DispatchServices,
  signal: AbortSignal,
) {
  const data = UsageReceiptSchema.parse(usage);
  signal.throwIfAborted();
  if (
    op.rootId !== data.rootId ||
    op.rootId !== ctx.rootId ||
    op.operationId !== data.operationId ||
    op.orgId !== ctx.scope.orgId ||
    op.actor !== ctx.scope.userId ||
    op.action !== step.action ||
    !(await services.authorize(ctx, step, signal))
  )
    throw Error("Completion refused");
  const existing = await services.lock(OperationSchema.parse(op), tx);
  if (existing) {
    OperationTransitionSchema.parse({ kind: "redelivery", previous: existing.op, current: op });
    return existing.receipt;
  }
  if (data.status !== "confirmed") throw Error("待对账，保留预留");
  signal.throwIfAborted();
  const settled = await services.settle(reservation, data, tx, signal);
  if ("code" in settled) throw Error("Settlement refused");
  await services.remember(op, settled, tx);
  return settled;
}
export function deliveryChain(
  artifact: Ref,
  ctx: ExecutionContext,
  review: IntentReviewDecision,
  plan: RuntimeSnapshot,
  receipts: ReadonlyMap<string, Ref>,
  proofs: ReadonlyMap<string, Ref>,
) {
  const s = RuntimeSnapshotSchema.parse(plan);
  if (
    !ctx.position ||
    !ctx.criteria ||
    !ctx.review ||
    !s.review ||
    !sameRef(s.review, ctx.review) ||
    review.status !== "pass" ||
    !sameRef(review.decisionRef, ctx.review) ||
    !ctx.goal ||
    !sameRef(review.subject, ctx.goal) ||
    !sameRef(ctx.identity, s.identity) ||
    s.trace.workId !== ctx.trace.workId ||
    s.trace.inferenceId !== ctx.trace.inferenceId ||
    s.trace.runId !== ctx.trace.runId ||
    !s.primary ||
    !sameRef(s.primary, ctx.position.primary) ||
    !s.candidates.length
  )
    throw Error("Lineage mismatch");
  if (
    !ctx.requiredEvidence.every((required) => s.evidence.some((ref) => sameRef(ref, required))) ||
    !review.constraints.every((c) => {
      const proof = proofs.get(c.id);
      return proof && s.evidence.some((ref) => sameRef(ref, proof));
    })
  )
    throw Error("必要证据缺失");
  if (
    s.candidates.some((c) => c.mandatory && !receipts.has(c.id)) ||
    s.skipped.some((row) => row.reason.startsWith("暂停"))
  )
    throw Error("必做未结清");
  return {
    artifact,
    trace: s.trace,
    appointment: ctx.position.appointment,
    primary: s.primary,
    additions: s.additions,
    review,
    criteria: ctx.criteria,
    personalityRevision: s.personalityRevision,
    steps: s.candidates,
    chosen: s.chosen,
    skipped: s.skipped,
    receipts: [...receipts],
    ceilings: s.ceilings,
    reserved: s.reserved,
    actual: s.actual,
    proofs: [...proofs],
    evidence: s.evidence,
  };
}
