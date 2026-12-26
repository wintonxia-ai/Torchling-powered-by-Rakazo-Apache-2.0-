import { AsyncLocalStorage } from "node:async_hooks";
import type { AgentRuntimeEvent } from "@rakazo/adapter-kit";
import type {
  A2Ports,
  ExecutionContext,
  Ref,
  StageATx,
  StepRequest,
  UsageReceipt,
} from "@rakazo/contracts/stage-a";
import type { Pool } from "@rakazo/db";
import { startPrivateWorkflow } from "@rakazo/db";
import type { BillingTx } from "@rakazo/db/stage-a";
import { readable, verifyDm } from "@rakazo/db/stage-a";
import { getLogger } from "@rakazo/logging";
import { createToolCallXmlSanitizer } from "../../runs/turn/tool-call-xml-sanitizer.js";
import { stageAHooks, withAuthorizedTurn } from "../access/dispatch-guard.js";
import { systemSlot } from "../access/position.prompt.js";
import { mountRouter } from "../intent/dispatch.js";
import { reviewPort } from "../intent/review.js";
import { routePort } from "../intent/route.js";
import { skillPort } from "../intent/skill-read.js";
import { windowPort } from "../intent/window.js";
import { createMarkedReply } from "./reply-marker.js";
import type { BoundServices } from "./turn.js";
import { connectTurn } from "./turn.js";
import { takeReplayAnswer } from "./usage-evidence.js";

const db = startPrivateWorkflow.intent;
type Router = Parameters<typeof mountRouter>[0];
type Entry = Parameters<typeof db.mountIntent>[0];
type Binding = Awaited<ReturnType<Router["resolve"]>>;
type Attempt = Omit<BoundServices, "initial" | "signal"> & {
  replyMarker?: string;
  reconcile?: () => Promise<boolean>;
  // Read the provider usage and the execution exit/lock evidence, even on abort.
  finish: (
    hold: Ref,
    complete: boolean,
  ) => Promise<{ tx: StageATx; receipt: UsageReceipt; signal: AbortSignal } | null>;
};
export type PhaseOneServices = {
  resolveEntry: Entry["resolve"];
  resolveTurn: (
    ...args: Parameters<Router["resolve"]>
  ) => Promise<Omit<Binding, "reserve" | "inference">>;
  estimate: (
    ctx: ExecutionContext,
    signal: AbortSignal,
  ) => Promise<{
    operation: Parameters<A2Ports["reserve"]>[1];
    bounds: Parameters<A2Ports["reserve"]>[2];
    tx: StageATx;
  }>;
  attempt: (
    ctx: ExecutionContext,
    step: StepRequest,
    hold: Ref,
    signal: AbortSignal,
  ) => Promise<Attempt>;
  billing: <T>(tx: StageATx, work: (bound: BillingTx) => Promise<T>) => Promise<T>;
  review: Parameters<typeof reviewPort>;
  route: Parameters<typeof routePort>;
  window: Parameters<typeof windowPort>;
  skills: Parameters<typeof skillPort>;
  verifyOutbound: Router["ports"]["verifyOutbound"];
  buildStepRequest: Router["ports"]["buildStepRequest"];
};
// No request, header or prompt can supply a transaction or a principal.
const services = new AsyncLocalStorage<PhaseOneServices>();
export function withStageAServices<T>(bound: PhaseOneServices, work: () => Promise<T>) {
  return services.run(bound, work);
}
function current() {
  const s = services.getStore();
  if (!s) throw Error("缺少经服务端核验的授权和计费上下文");
  return s;
}
export async function* authorized(
  ctx: ExecutionContext,
  step: StepRequest,
  hold: Ref,
  signal: AbortSignal,
  run: () => AsyncIterable<AgentRuntimeEvent>,
) {
  const authority = current();
  const bound = await authority.attempt(ctx, step, hold, signal);
  const turn = connectTurn({
    ...bound,
    initial: { ctx, step, system: systemSlot(ctx, step) },
    signal,
  });
  const source = withAuthorizedTurn(turn, () => run()[Symbol.asyncIterator]());
  const service = ctx.scope.channel === "service";
  const reply = service || bound.replyMarker ? createMarkedReply(bound.replyMarker, service) : null;
  const xml = createToolCallXmlSanitizer();
  let sawTool = false;
  let complete = false;
  let answered = false;
  let failure: Error | undefined;
  try {
    for (;;) {
      signal.throwIfAborted();
      const event = await withAuthorizedTurn(turn, () => source.next());
      if (event.done) {
        complete = true;
        break;
      }
      const value = event.value;
      if (
        value.type === "tool" ||
        value.type === "ask" ||
        value.type === "takeover" ||
        value.type === "turn"
      ) {
        if (value.type !== "turn") sawTool = true;
        const flushed = xml.flush();
        if (flushed) {
          const safe = reply ? reply.push(flushed) : flushed;
          if (safe) yield { type: "text" as const, text: safe };
        }
        yield value;
        continue;
      }
      if (value.type === "text") {
        const clean = xml.push(value.text);
        if (!clean) continue;
        const text = reply ? reply.push(clean) : clean;
        if (text) yield { ...value, text };
        continue;
      }
      if (value.type === "done") {
        const sanitized = xml.finish(value.text, { allowFallback: !sawTool });
        if (reply) {
          if (sanitized.delta) {
            const flushed = reply.push(sanitized.delta);
            if (flushed) yield { type: "text" as const, text: flushed };
          }
          const { delta, text } = reply.finish(sanitized.text);
          if (delta) yield { type: "text" as const, text: delta };
          answered = Boolean(text?.trim());
          yield { ...value, text };
        } else {
          if (sanitized.delta) yield { type: "text" as const, text: sanitized.delta };
          answered = Boolean(sanitized.text?.trim());
          yield { ...value, text: sanitized.text };
        }
        continue;
      }
      yield value;
    }
  } finally {
    try {
      if (!complete && source.return) await withAuthorizedTurn(turn, () => source.return?.());
    } finally {
      const exit = await bound.finish(hold, complete);
      if (exit) {
        const settled = await authority.billing(exit.tx, (bound) =>
          db.billingPorts(() => bound).settle(hold, exit.receipt, exit.tx, exit.signal),
        );
        if ("code" in settled) failure = Error(settled.reason);
      } else if (complete) {
        // An acknowledged pending charge is not a settlement. Never retry a completed action
        // merely because its usage evidence could not be matched on this attempt.
        if (answered && !signal.aborted && takeReplayAnswer(ctx) && (await bound.reconcile?.())) {
          signal.throwIfAborted();
          getLogger().warn("run.replay.usage_pending", { outcome: "reconciling" });
        } else failure = Error("缺少退出和用量证据，保留预占待核对");
      }
    }
  }
  if (failure) throw failure;
}
export function mountPhaseOne(pool: Pool) {
  db.mountIntent({
    resolve: (input) => current().resolveEntry(input),
    ports: { reviewDraft: (...args) => reviewPort(...current().review)(...args) },
  });
  mountRouter({
    verifyDm: verifyDm(pool, readable),
    async resolve(...args) {
      const services = current();
      return {
        ...(await services.resolveTurn(...args)),
        inference: authorized,
        async reserve(ctx, signal) {
          const { operation, bounds, tx } = await services.estimate(ctx, signal);
          if (operation.orgId !== ctx.scope.orgId || operation.rootId !== ctx.rootId)
            throw Error("计费范围不一致");
          const hold = await services.billing(tx, (bound) =>
            db.billingPorts(() => bound).reserve(ctx.rootId, operation, bounds, tx, signal),
          );
          if ("code" in hold) throw Object.assign(Error(hold.reason), { code: hold.code });
          return hold;
        },
      };
    },
    ports: {
      selectModel: (...args) => routePort(...current().route)(...args),
      readSkill: (...args) => skillPort(...current().skills)(...args),
      fitWindow: (...args) => windowPort(...current().window)(...args),
      verifyOutbound: (...args) => current().verifyOutbound(...args),
      buildStepRequest: (...args) => current().buildStepRequest(...args),
    },
  });
  return stageAHooks;
}
