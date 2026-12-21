import { isDeepStrictEqual } from "node:util";
import type {
  A1Ports,
  Effect,
  ExecutionContext,
  PositionPin,
  Ref,
  Rejection,
  Scope,
  StageATx,
  StepRequest,
  Trace,
} from "@rakazo/contracts/stage-a";
import {
  ExecutionContextSchema,
  PositionPinSchema,
  RefSchema,
  ScopeSchema,
  StepRequestSchema,
  TraceSchema,
} from "@rakazo/contracts/stage-a";
import type { AccessFacts, PositionBody, VersionEntry } from "@rakazo/db";
import { checkAction } from "./check-action.js";
import type { ActivationTask } from "./position.prompt.js";
import { PositionCache, renderPosition, selectPositions, systemSlot } from "./position.prompt.js";

type Base = Omit<
  ExecutionContext,
  "v" | "scope" | "trace" | "permission" | "position" | "selectedModel"
>;
export type RevisionVector = {
  base: Base;
  task?: Ref;
  activation: ActivationTask;
  entries: readonly VersionEntry[];
  language: string;
  limit: number;
  read: Effect;
  locked?: PositionPin;
  change?: { previous: Ref; review: Ref; confirmed: Ref };
};
// Read metadata under the verified session. The lookup must use dispatch + step + bot for locks.
// No pin, actor, permission, epoch or review evidence is accepted from HTTP.
export interface AccessSource {
  vector(scope: Scope, trace: Trace, signal: AbortSignal, tx?: StageATx): Promise<RevisionVector>;
  body(scope: Scope, ref: Ref, signal: AbortSignal): Promise<PositionBody>;
  facts(
    scope: Scope,
    trace: Trace,
    effect: Effect,
    signal: AbortSignal,
    tx?: StageATx,
  ): Promise<AccessFacts>;
  classifySend(ctx: ExecutionContext, step: StepRequest, signal: AbortSignal): Promise<Effect>;
  pause(scope: Scope, trace: Trace, signal: AbortSignal): Promise<void>;
}
function blocked(): Rejection {
  return {
    code: "ACCESS_DENIED",
    reason: "权限、版本或岗位不可核实",
    nextAction: "暂停并重新判定",
    safeToRetry: false,
  };
}
export function createAccess(source: AccessSource) {
  const cache = new PositionCache();
  async function resolveExecutionContext(
    scope: Scope,
    trace: Trace,
    signal: AbortSignal,
    task?: Ref,
    pin?: PositionPin,
    tx?: StageATx,
  ) {
    signal.throwIfAborted();
    const s = ScopeSchema.parse(scope),
      t = TraceSchema.parse(trace);
    const v = structuredClone(await source.vector(s, t, signal, tx));
    if (!isDeepStrictEqual(task && RefSchema.parse(task), v.task) || !!t.dispatchId !== !!v.locked)
      throw Error("派发或任务版本不匹配");
    if (
      v.change &&
      (!v.base.review ||
        !isDeepStrictEqual(v.base.review, v.change.review) ||
        !isDeepStrictEqual(v.task, v.change.confirmed) ||
        isDeepStrictEqual(v.change.previous, v.change.confirmed))
    )
      throw Error("变更未重新确认");
    if (pin && !isDeepStrictEqual(PositionPinSchema.parse(pin), v.locked))
      throw Error("不能自行指定锁版");
    const f = await source.facts(s, t, v.read, signal, tx);
    if (
      v.read.action !== "read" ||
      !f.access.includes("read") ||
      f.revoked.includes(f.domain) ||
      !f.enabled ||
      f.prohibited ||
      v.base.authEpoch !== f.epoch ||
      !isDeepStrictEqual(s, f.scope)
    )
      throw Error("读取已被撤销");
    const locked = v.locked && PositionPinSchema.parse(v.locked);
    if (
      locked &&
      ![locked, ...locked.additions].every((a) =>
        f.appointments.some((r) => isDeepStrictEqual(r, a.appointment)),
      )
    ) {
      await source.pause(s, t, signal);
      throw Error("撤岗，暂停并重新判定");
    }
    const base = { ...v.base, v: 1 as const, scope: s, trace: t, actorMode: f.actorMode };
    const choice = locked ?? selectPositions(v.entries, v.activation);
    // Authorize the metadata before dereferencing a body. Re-evaluate after loading as well.
    const probe = {
      ...base,
      position: choice
        ? {
            ...choice,
            contentDigest: locked?.contentDigest ?? choice.primary.digest,
          }
        : null,
    };
    if (!checkAction(probe, v.read, f).allowed) throw Error("无权读取岗位");
    const position = await cache.resolve(
      s,
      v.entries,
      v.activation,
      v.language,
      v.limit,
      (r) => source.body(s, r, signal),
      locked,
    );
    const latest = await source.vector(s, t, signal, tx);
    if (!isDeepStrictEqual(v, latest)) {
      cache.invalidate();
      throw Error("核权期间岗位修订变化");
    }
    const current = { ...base, position };
    const permission = checkAction(current, v.read, await source.facts(s, t, v.read, signal, tx));
    signal.throwIfAborted();
    if (!permission.allowed) throw Error(permission.reason);
    return ExecutionContextSchema.parse({
      ...v.base,
      v: 1,
      scope: s,
      trace: t,
      position,
      permission,
    });
  }
  async function check(ctx: ExecutionContext, action: Effect, signal: AbortSignal, tx?: StageATx) {
    const c = ExecutionContextSchema.parse(ctx);
    const v = await source.vector(c.scope, c.trace, signal, tx);
    const fresh = await resolveExecutionContext(c.scope, c.trace, signal, v.task, undefined, tx);
    const { permission, selectedModel, ...basis } = c;
    const { permission: current, ...verified } = fresh;
    if (!isDeepStrictEqual(basis, verified) || permission.actorMode !== current.actorMode)
      throw Error("执行依据已改变");
    const f = await source.facts(c.scope, c.trace, action, signal, tx);
    signal.throwIfAborted();
    return checkAction({ ...fresh, selectedModel, actorMode: current.actorMode }, action, f);
  }
  async function guard<T>(signal: AbortSignal, work: () => Promise<T>) {
    try {
      signal.throwIfAborted();
      return await work();
    } catch {
      signal.throwIfAborted();
      return blocked();
    }
  }
  const ports: A1Ports = {
    resolveExecutionContext: (s, t, signal, task, pin) =>
      guard(signal, () => resolveExecutionContext(s, t, signal, task, pin)),
    checkAction: (ctx, e, tx, signal) => guard(signal, () => check(ctx, e, signal, tx)),
    renderPosition: (p, signal) =>
      guard(signal, async () => {
        const { six, digest } = renderPosition(p);
        return { six, digest };
      }),
    verifyOutbound: (ctx, raw, signal) =>
      guard(signal, async () => {
        const step = StepRequestSchema.parse(raw);
        systemSlot(ctx, step);
        const action = await source.classifySend(ctx, step, signal);
        if (action.action !== "send") throw Error("送模动作不匹配");
        return check(ctx, action, signal);
      }),
  };
  return { ports, invalidate: () => cache.invalidate() };
}
