import type {
  A4Ports,
  Operation,
  Ref,
  Scope,
  StageATx,
  StatusFrame,
  StreamFrame,
} from "@rakazo/contracts/stage-a";
import {
  OperationSchema,
  RefSchema,
  ScopeSchema,
  StatusFrameSchema,
  StreamFrameSchema,
  sameRef,
} from "@rakazo/contracts/stage-a";
import type { TurnTransaction } from "./origin.js";
import { bindTurns } from "./origin.js";

export interface LiveTransaction extends TurnTransaction {
  // Must use the caller's locked original row and verified actor, never start a nested transaction.
  preview(scope: Scope, id: string): Promise<Ref>;
  apply(scope: Scope, object: Ref, key: Operation): Promise<Ref>;
  enqueueOnce(scope: Scope, receipt: Ref): Promise<Ref>;
}
interface LiveComposition {
  transaction(tx: StageATx): LiveTransaction;
  open(
    scope: Scope,
    object: Ref,
    signal: AbortSignal,
  ): Promise<AsyncIterable<StatusFrame | StreamFrame>>;
  readable(scope: Scope, object: Ref, frame: StatusFrame | StreamFrame): Promise<boolean>;
}
async function* authorized(
  port: LiveComposition,
  scope: Scope,
  object: Ref,
  source: AsyncIterable<StatusFrame | StreamFrame>,
  signal: AbortSignal,
) {
  for await (const input of source) {
    signal.throwIfAborted();
    const frame = StatusFrameSchema.or(StreamFrameSchema).parse(input);
    if (("turnId" in frame ? frame.turnId : frame.subscriptionId) !== object.id)
      throw Error("订阅对象已变化");
    if (frame.kind !== "revoked" && !(await port.readable(scope, object, frame)))
      throw Error("读取权限已变化");
    signal.throwIfAborted();
    yield frame;
    if (frame.kind === "revoked" && frame.domain === "conversation") return;
  }
}
export function livePorts(port: LiveComposition): A4Ports {
  return {
    ...bindTurns(port.transaction.bind(port)),
    async subscribe(scope, object, signal) {
      signal.throwIfAborted();
      const actor = ScopeSchema.parse(scope),
        ref = RefSchema.parse(object);
      return authorized(port, actor, ref, await port.open(actor, ref, signal), signal);
    },
    async confirmOrganization(scope, object, key, tx, signal) {
      signal.throwIfAborted();
      const actor = ScopeSchema.parse(scope),
        ref = RefSchema.parse(object),
        op = OperationSchema.parse(key);
      if (
        op.actor !== actor.userId ||
        op.orgId !== actor.orgId ||
        op.rootId !== ref.id ||
        op.digest !== ref.digest ||
        op.action !== "confirmOrganization"
      )
        throw Error("请由当前负责人重新核对变更");
      const db = port.transaction(tx);
      if (!sameRef(await db.preview(actor, ref.id), ref)) throw Error("版本已变化，请重新确认");
      signal.throwIfAborted();
      const receipt = RefSchema.parse(await db.apply(actor, ref, op));
      signal.throwIfAborted();
      await db.enqueueOnce(actor, receipt);
      return receipt;
    },
    async notify(scope, receipt, tx, signal) {
      signal.throwIfAborted();
      return RefSchema.parse(
        await port.transaction(tx).enqueueOnce(ScopeSchema.parse(scope), RefSchema.parse(receipt)),
      );
    },
  };
}
