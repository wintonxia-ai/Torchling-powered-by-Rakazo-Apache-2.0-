import { createHash } from "node:crypto";
import type {
  ExecutionContext,
  OperationKey,
  PermissionFourLayerCheck,
} from "@rakazo/contracts/stage-a";
import {
  ExecutionContextSchema,
  OperationKeySchema,
  PermissionFourLayerCheckSchema,
} from "@rakazo/contracts/stage-a";
import type { AccessTx } from "./positions.js";

export class OperationKeyConflict extends Error {
  constructor() {
    super("操作键冲突，原回执已绑定其他内容");
  }
}
export class AccessCommitDenied extends Error {
  constructor() {
    super("提交许可已失效");
  }
}

type Receipt = { id: string; digest: string };
type Ledger = {
  read: (key: OperationKey) => Promise<Receipt | undefined>;
  // Persist the action intent, approval consumption and receipt in this transaction.
  // External effects are sent from the existing outbox only after commit.
  record: (key: OperationKey, digest: string) => Promise<Receipt>;
};
export async function commitAccessOnce(
  tx: AccessTx,
  ctx: ExecutionContext,
  key: OperationKey,
  authorize: () => Promise<PermissionFourLayerCheck>,
  ledger: Ledger,
) {
  const c = ExecutionContextSchema.parse(ctx),
    k = OperationKeySchema.parse(key);
  if (c.scope.orgId !== k.orgId || c.scope.userId !== k.actor) throw new AccessCommitDenied();
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(k)},0))`;
  const decision = PermissionFourLayerCheckSchema.parse(await authorize());
  if (
    !decision.allowed ||
    decision.actorMode !== c.permission.actorMode ||
    decision.action.operationId !== k.operationId ||
    decision.action.action !== k.action ||
    Date.parse(decision.validUntil) <= Date.now()
  )
    throw new AccessCommitDenied();
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        c.rootId,
        c.scope,
        c.identity,
        c.position?.appointment,
        c.position?.contentDigest,
        c.goal,
        c.criteria,
        c.binding,
        c.selectedModel,
        c.authEpoch,
        decision.policyRev,
        decision.action,
      ]),
    )
    .digest("hex");
  const prior = await ledger.read(k);
  if (Date.parse(decision.validUntil) <= Date.now()) throw new AccessCommitDenied();
  if (prior && prior.digest !== digest) throw new OperationKeyConflict();
  if (prior) return prior;
  const receipt = await ledger.record(k, digest);
  if (!receipt.id || receipt.digest !== digest) throw Error("写入回执不匹配");
  return receipt;
}
