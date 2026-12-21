import { z } from "zod";
import { RecallAndStopStateSchema, StatusFrameSchema, StreamFrameSchema } from "../events.js";
import { DebugRevocationSchema, debugRevocation } from "./multi-position-after-tool.js";

export const ConcurrentRecallRevokeSchema = z
  .object({
    debugRevocation: DebugRevocationSchema,
    revoked: StatusFrameSchema.refine((f) => f.kind === "revoked" && f.domain === "conversation"),
    late: StreamFrameSchema,
    discardLate: z.literal(true),
    pending: RecallAndStopStateSchema,
    final: RecallAndStopStateSchema,
  })
  .strict()
  .refine(
    ({ late, revoked, pending, final }) =>
      BigInt(late.accessEpoch) < BigInt(revoked.accessEpoch) &&
      pending.state === "reconciling" &&
      pending.receipts.length > 0 &&
      pending.stoppedBranches.length > 0 &&
      final.state === "stopped" &&
      final.dispositionId === pending.dispositionId &&
      pending.pendingRuns.every((id) => final.stoppedBranches?.some((b) => b.runId === id)),
  )
  .readonly();
const ref = (id: string) => ({ id, rev: "1", digest: "b".repeat(64) });
const stopped = (runId: string) => ({
  runId,
  exitProof: [ref(`exit-${runId}`)],
  locksReleased: true,
});
const common = { dispositionId: "recall-1", receipts: [ref("already-delivered")] };
export const concurrentRecallRevoke = ConcurrentRecallRevokeSchema.parse({
  debugRevocation,
  revoked: {
    kind: "revoked",
    subscriptionId: "conversation",
    seq: "5",
    accessEpoch: "10",
    domain: "conversation",
  },
  late: {
    kind: "delta",
    messageId: "msg",
    turnId: "turn",
    seq: "4",
    accessEpoch: "8",
    text: "late",
  },
  discardLate: true,
  pending: { ...common, state: "reconciling", stoppedBranches: [stopped("A")], pendingRuns: ["B"] },
  final: {
    ...common,
    state: "stopped",
    stoppedBranches: [stopped("A"), stopped("B")],
    pendingRuns: [],
    locksReleased: true,
    exitProof: [ref("exit-A"), ref("exit-B")],
    retained: common.receipts,
  },
});
