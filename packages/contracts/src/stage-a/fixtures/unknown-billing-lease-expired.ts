import { z } from "zod";
import { OperationTransitionSchema, UtcSchema } from "../common.js";
import { LocalRuntimeProtocolSchema } from "../local-runtime.js";
import { UsageReceiptSchema } from "../ports.js";
export const UnknownBillingLeaseExpiredSchema = z
  .object({
    now: UtcSchema,
    frame: LocalRuntimeProtocolSchema,
    receipt: UsageReceiptSchema,
    replay: OperationTransitionSchema,
    newAttempt: OperationTransitionSchema,
    settlementsAfterReplay: z.literal(1),
    settlementsWhileUnknown: z.literal(0),
    retryAllowed: z.literal(false),
    mayWrite: z.literal(false),
  })
  .strict()
  .refine(
    ({ frame, now, receipt, replay, newAttempt }) =>
      frame.kind === "renew" &&
      Date.parse(frame.lease.expiresAt) < Date.parse(now) &&
      receipt.status === "unknown" &&
      receipt.usage.costMicros === null &&
      replay.kind === "redelivery" &&
      newAttempt.kind === "newAttempt" &&
      replay.current.operationId === receipt.operationId &&
      replay.current.rootId === receipt.rootId &&
      newAttempt.previous.operationId === receipt.operationId &&
      newAttempt.current.rootId === receipt.rootId,
  )
  .readonly();
const digest = "c".repeat(64);
const operation = {
  orgId: "org",
  actor: "actor",
  operationId: "op1",
  action: "infer",
  rootId: "root",
  digest,
};
export const unknownBillingLeaseExpired = UnknownBillingLeaseExpiredSchema.parse({
  now: "2026-12-16T02:00:00Z",
  frame: {
    kind: "renew",
    v: 1,
    connectionId: "connection",
    deviceId: "device",
    runId: "run",
    lease: {
      bindingId: "binding",
      bindingRevision: "5",
      installationId: "installation",
      deviceId: "device",
      accountRef: "account",
      fence: "9007199254740993",
      expiresAt: "2026-12-16T01:00:00Z",
      scopeDigest: digest,
    },
  },
  receipt: {
    v: 1,
    operationId: "op1",
    rootId: "root",
    receiptRef: { id: "pending", rev: "1", digest },
    status: "unknown",
    usage: {
      tokens: null,
      costMicros: null,
      currency: null,
      steps: 1,
      calls: 1,
      elapsedMs: 500,
      slots: 1,
    },
  },
  replay: { kind: "redelivery", previous: operation, current: operation },
  newAttempt: {
    kind: "newAttempt",
    previous: operation,
    current: { ...operation, operationId: "op2" },
  },
  settlementsWhileUnknown: 0,
  settlementsAfterReplay: 1,
  retryAllowed: false,
  mayWrite: false,
});
