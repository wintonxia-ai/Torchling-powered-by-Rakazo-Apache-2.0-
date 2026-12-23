import { isDeepStrictEqual } from "node:util";
import type {
  A1Ports,
  Effect,
  ExecutionContext,
  Ref,
  StageATx,
  UsageReceipt,
} from "@rakazo/contracts/stage-a";
import type { AccessFacts, Prisma } from "@rakazo/db";
import { serializedEvidence } from "../../runtime/pi/stage-a-bridge/hooks.js";
import { checkAction } from "../access/check-action.js";
import type { ActionPhase, AuthorizedTurn } from "../access/dispatch-guard.js";
import type { Arguments, Policy } from "../intent/effects.js";
import { classifyEffect, effectPort } from "../intent/effects.js";
import type { WireProof } from "../schedule/inference-trace.js";
import { inspectPosition, recordInference } from "../schedule/inference-trace.js";

type TxClient = Prisma.TransactionClient;
type Loaded = { args: Arguments; policy: Policy; approvalId?: string };
export type BoundServices = {
  ports: A1Ports;
  initial: AuthorizedTurn["initial"];
  computerTarget?: AuthorizedTurn["computerTarget"];
  sent?: AuthorizedTurn["sent"];
  decode: AuthorizedTurn["decode"];
  signal: AbortSignal;
  tx: StageATx;
  resolve: (
    client: TxClient | undefined,
    input: { phase: ActionPhase; name: string; args: unknown; id: string },
    signal: AbortSignal,
  ) => Promise<Loaded>;
  facts: (
    ctx: ExecutionContext,
    effect: Effect,
    tx: StageATx,
    client: TxClient | undefined,
    required: readonly Ref[],
    signal: AbortSignal,
  ) => Promise<AccessFacts>;
};
// The effect and its risk references are valid for one decision only. A Prisma
// claim handle cannot be re-used by a later operation or another turn.
export function connectTurn(service: BoundServices): AuthorizedTurn {
  const clients = new WeakMap<StageATx, TxClient>();
  const classified = new WeakMap<Effect, { tx: StageATx; required: readonly Ref[] }>();
  const { signal, initial } = service;
  return {
    initial,
    signal,
    decode: service.decode,
    computerTarget: service.computerTarget,
    sent: service.sent,
    bindClaimTransaction(client) {
      signal.throwIfAborted();
      const handle = Object.freeze({}) as StageATx;
      clients.set(handle, client);
      return handle;
    },
    releaseClaimTransaction(handle) {
      clients.delete(handle);
    },
    async classify(phase, name, args, id, claim) {
      const tx = claim ?? service.tx;
      const client = claim ? clients.get(claim) : undefined;
      if (claim && !client) throw Error("工具事务已失效");
      const info = await service.resolve(client, { phase, name, args, id }, signal);
      if (
        info.args.operationId !== id ||
        info.args.actor !== initial.ctx.scope.userId ||
        !isDeepStrictEqual(info.args.scope, initial.ctx.scope)
      )
        throw Error("分类范围不一致");
      const raw = classifyEffect(info.args, info.policy);
      const result = await effectPort(async () => info)(raw.effect, info.policy.ref, signal);
      if ("code" in result) throw Error(result.reason);
      const effect = info.approvalId
        ? { ...result.effect, approvalId: info.approvalId }
        : result.effect;
      classified.set(effect, { tx, required: result.requiredApprovals });
      return { ctx: initial.ctx, effect, tx };
    },
    ports: {
      ...service.ports,
      async checkAction(ctx, effect, tx, abort) {
        const evidence = classified.get(effect);
        classified.delete(effect);
        const client = clients.get(tx);
        if (!evidence || evidence.tx !== tx || (!client && tx !== service.tx))
          throw Error("缺少同一事务的分类证据");
        signal.throwIfAborted();
        const facts = await service.facts(ctx, effect, tx, client, evidence.required, abort);
        abort.throwIfAborted();
        signal.throwIfAborted();
        if (evidence.required.length && !facts.confirmation.required.includes("mandatory")) {
          facts.confirmation = {
            ...facts.confirmation,
            required: [...facts.confirmation.required, "mandatory"],
          };
        }
        return checkAction({ ...ctx, actorMode: ctx.permission.actorMode }, effect, facts);
      },
    },
  };
}

type Attempt = Omit<
  WireProof,
  "wireDigest" | "copies" | "systemFragment" | "expected" | "inferenceId"
>;
// Called by the provider observer with the serialized bytes, after the outcome
// is known. A pre-send hook alone can never certify successful transmission.
export function observeAttempt(
  ctx: ExecutionContext,
  body: string,
  attempt: Attempt,
  outcome: "blocked" | "sent" | "usage",
  usage: UsageReceipt | null,
) {
  const evidence = serializedEvidence(body);
  const position = ctx.position
    ? inspectPosition(body, ctx.position)
    : { copies: 0, systemFragment: null };
  if (
    outcome !== "blocked" &&
    (evidence.systemCount !== 1 ||
      (ctx.position && (!position.systemFragment || position.copies !== 1)))
  )
    throw Error("实发系统位与岗位不符");
  return recordInference(ctx.trace, { phase: outcome, wireDigest: evidence.wireDigest }, usage, {
    ...attempt,
    ...position,
    wireDigest: evidence.wireDigest,
    expected: ctx.position,
    inferenceId: ctx.trace.inferenceId,
  });
}
