import type { A2Ports, ExecutionContext, Ref, StageATx } from "@rakazo/contracts/stage-a";
import { ExecutionContextSchema, RefSchema, sameRef } from "@rakazo/contracts/stage-a";
import { deadlineSignal, withAbort } from "@rakazo/core";
import { reference } from "./digest.js";

export type Candidate = {
  model: Ref;
  access: boolean;
  purposes: readonly ExecutionContext["purpose"][];
  outbound: boolean;
  capabilities: readonly string[];
  paths: readonly ExecutionContext["selectedPath"][];
  tier: string;
  main: boolean;
};
type Grader = {
  kind: "fast" | "localFree";
  model: Ref;
  reserve: (signal: AbortSignal) => Promise<Ref>;
  grade: (
    minimal: { capability: string; tiers: readonly string[] },
    hold: Ref,
    signal: AbortSignal,
  ) => Promise<unknown>;
};
export type Routing = {
  candidates: readonly Candidate[];
  manual?: Ref;
  vision: boolean;
  roleModel?: Ref;
  grader?: Grader;
  current: (model: Ref, signal: AbortSignal) => Promise<boolean>;
};
type Refusal = "access" | "egress" | "capability" | "path" | "purpose";
type Filtered = { modelRef: Ref; reason: Refusal; reasons: Refusal[] };
export type Observation = {
  filtered: Filtered[];
  eligible: Ref[];
  level: 1 | 2;
  rule: string;
  elapsedMs: number;
  gradedMs: number;
  // Monotonic milliseconds from performance.timeOrigin. Never truncate an observed overrun.
  startedAt?: number;
  deadlineAt?: number;
  fallbackAt?: number;
  abortedAt?: number;
  calls: number;
  grader?: Ref;
  destination?: Ref;
};
export function candidatesFor(
  ctx: ExecutionContext,
  capability: string,
  r: Routing,
  filtered: Filtered[] = [],
) {
  const needed = [
    capability,
    ...(r.vision ? ["vision"] : []),
    ...(ctx.selectedPath === "nativeLocal" ? ["localCode"] : []),
  ];
  return r.candidates.filter((c) => {
    const modelRef = RefSchema.parse(c.model);
    const reasons: Refusal[] = [];
    if (!c.access || !ctx.eligibleModels.some((m) => sameRef(modelRef, m))) reasons.push("access");
    if (!c.outbound) reasons.push("egress");
    if (!needed.every((k) => c.capabilities.includes(k))) reasons.push("capability");
    if (!c.paths.includes(ctx.selectedPath) || (r.roleModel && !sameRef(r.roleModel, modelRef)))
      reasons.push("path");
    if (!c.purposes.includes(ctx.purpose)) reasons.push("purpose");
    const reason = reasons[0];
    if (reason) filtered.push({ modelRef, reason, reasons });
    return !reason;
  });
}
const gradeLimitMs = 500;
async function gradeOnce(
  grader: Grader,
  capability: string,
  tiers: string[],
  o: Observation,
  parent: AbortSignal,
) {
  const cutoff = new AbortController();
  const start = performance.now(),
    end = start + gradeLimitMs;
  o.startedAt = start;
  o.deadlineAt = end;
  const clock = AbortSignal.any([deadlineSignal(gradeLimitMs, parent), cutoff.signal]);
  const check = () => {
    parent.throwIfAborted();
    if (performance.now() >= end && !clock.aborted)
      cutoff.abort(new DOMException("分档超时", "TimeoutError"));
    clock.throwIfAborted();
  };
  const onAbort = () => {
    o.abortedAt = performance.now();
  };
  clock.addEventListener("abort", onAbort, { once: true });
  try {
    check();
    const reserved = await withAbort(grader.reserve(clock), clock);
    check();
    const hold = RefSchema.parse(reserved);
    check();
    o.calls++;
    const answer = await withAbort(
      grader.grade({ capability, tiers: [...tiers] }, hold, clock),
      clock,
    );
    check();
    if (typeof answer === "string" && tiers.includes(answer)) {
      o.rule = "tier";
      return answer;
    }
    o.rule = "invalid";
  } catch {
    parent.throwIfAborted();
    if (performance.now() >= end && !clock.aborted)
      cutoff.abort(new DOMException("分档超时", "TimeoutError"));
    o.rule = clock.aborted ? "timeout" : "unavailable";
  } finally {
    clock.removeEventListener("abort", onAbort);
    const settled = performance.now();
    o.gradedMs = settled - start;
    if (o.rule !== "tier") o.fallbackAt = settled;
  }
}
export async function selectModel(
  ctx: ExecutionContext,
  capability: string,
  r: Routing,
  signal: AbortSignal,
  record: (o: Observation) => Promise<void>,
) {
  const start = performance.now();
  signal.throwIfAborted();
  if (!ctx.permission.allowed || Date.parse(ctx.permission.validUntil) <= Date.now())
    throw Error("执行权限已撤回");
  const filtered: Filtered[] = [];
  const pool = candidatesFor(ctx, capability, r, filtered);
  const o: Observation = {
    filtered,
    eligible: pool.map((c) => RefSchema.parse(c.model)),
    level: 1,
    rule: "configure",
    elapsedMs: 0,
    gradedMs: 0,
    calls: 0,
  };
  const main = pool.find((c) => c.main),
    manual = r.manual ?? ctx.selectedModel;
  let choice = main ?? pool[0];
  if (manual) {
    o.rule = "manual";
    choice = pool.find(
      (c) =>
        sameRef(c.model, manual) && (!ctx.selectedModel || sameRef(ctx.selectedModel, c.model)),
    );
  } else if (r.vision || capability === "vision") o.rule = "vision";
  else if (ctx.selectedPath === "nativeLocal") o.rule = "localCode";
  else if (r.roleModel) o.rule = "role";
  else if (pool.length === 1) o.rule = "only";
  else if (pool.length) {
    const tiers = [...new Set(pool.map((c) => c.tier))];
    if (tiers.length < 2) o.rule = "singleTier";
    else {
      o.level = 2;
      o.rule = "unavailable";
      const grader = r.grader;
      if (grader && ["fast", "localFree"].includes(grader.kind)) {
        o.grader = RefSchema.parse(grader.model);
        const tier = await gradeOnce(grader, capability, tiers, o, signal);
        choice = pool.find((c) => c.tier === tier) ?? main;
      } else choice = main;
    }
  }
  signal.throwIfAborted();
  if (choice && !(await r.current(choice.model, signal))) {
    choice =
      o.level === 2 && main && main !== choice && (await r.current(main.model, signal))
        ? main
        : undefined;
    o.rule = "revoked";
  }
  signal.throwIfAborted();
  o.elapsedMs = performance.now() - start;
  if (choice) o.destination = RefSchema.parse(choice.model);
  await record(o);
  signal.throwIfAborted();
  if (!o.destination)
    throw Error(
      manual
        ? "手选模型与当前权限、能力或路径不兼容，请重新选择"
        : "无合格主力，请在模型设置中配置",
    );
  return {
    modelRef: o.destination,
    routeReceipt: reference(ctx.trace.inferenceId, ctx.authEpoch, o),
  };
}
export function routePort(
  load: (
    ctx: ExecutionContext,
    capability: string,
    tx: StageATx,
    signal: AbortSignal,
  ) => Promise<Routing>,
  record: (ctx: ExecutionContext, o: Observation) => Promise<void>,
): A2Ports["selectModel"] {
  return async (ctx, capability, tx, signal) => {
    const parsed = ExecutionContextSchema.parse(ctx);
    return selectModel(
      parsed,
      capability,
      await load(parsed, capability, tx, signal),
      signal,
      (o) => record(parsed, o),
    );
  };
}
