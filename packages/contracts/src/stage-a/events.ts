import { z } from "zod";
import {
  DecimalSchema,
  DescriptionSchema,
  DigestSchema,
  IdListSchema,
  IdSchema,
  RefListSchema,
  RefSchema,
  RevisionSchema,
  sameRef,
  unique,
} from "./common.js";

const exitProof = z.array(RefSchema).min(1).readonly();
export const StoppedBranchSchema = z
  .object({ runId: IdSchema, exitProof, locksReleased: z.literal(true) })
  .strict()
  .readonly();
export type StoppedBranch = z.infer<typeof StoppedBranchSchema>;
const stoppedBranches = z
  .array(StoppedBranchSchema)
  .refine((rows) => unique(rows.map((r) => r.runId)))
  .readonly();
const parts = {
  dispositionId: IdSchema,
  receipts: RefListSchema,
  stoppedBranches,
  pendingRuns: IdListSchema,
};
export const RecallAndStopStateSchema = z
  .discriminatedUnion("state", [
    z.object({ state: z.literal("active") }).strict(),
    z
      .object({
        state: z.literal("queuedCancelled"),
        dispositionId: IdSchema,
        neverStarted: z.literal(true),
      })
      .strict(),
    z.object({ ...parts, state: z.enum(["stopping", "reconciling"]) }).strict(),
    z
      .object({
        ...parts,
        state: z.literal("stopped"),
        exitProof,
        locksReleased: z.literal(true),
        retained: RefListSchema,
        pendingRuns: z.tuple([]).readonly().optional(),
        receipts: RefListSchema.optional(),
        stoppedBranches: stoppedBranches.optional(),
      })
      .strict(),
    z
      .object({
        state: z.literal("completed"),
        dispositionId: IdSchema,
        receipts: RefListSchema,
        irreversible: z.boolean(),
      })
      .strict(),
  ])
  .refine((s) => {
    if (s.state === "stopping" || s.state === "reconciling") {
      const stopped = new Set(s.stoppedBranches.map((b) => b.runId));
      return s.pendingRuns.length > 0 && !s.pendingRuns.some((id) => stopped.has(id));
    }
    if (s.state === "stopped" && s.stoppedBranches) {
      return s.stoppedBranches.every((branch) =>
        branch.exitProof.every((proof) => s.exitProof.some((item) => sameRef(proof, item))),
      );
    }
    return true;
  }, "Missing branch proof or conflicting branch state")
  .readonly();
export type RecallAndStopState = z.infer<typeof RecallAndStopStateSchema>;
const stream = {
  messageId: IdSchema,
  turnId: IdSchema,
  seq: DecimalSchema,
  accessEpoch: RevisionSchema,
};
export const StreamFrameSchema = z
  .discriminatedUnion("kind", [
    z.object({ ...stream, kind: z.literal("delta"), text: DescriptionSchema }).strict(),
    z.object({ ...stream, kind: z.literal("end"), digest: DigestSchema }).strict(),
    z.object({ ...stream, kind: z.literal("error"), code: IdSchema }).strict(),
  ])
  .readonly();
export type StreamFrame = z.infer<typeof StreamFrameSchema>;
export const RevocationDomainSchema = z.enum(["debug", "conversation", "execution"]);
export type RevocationDomain = z.infer<typeof RevocationDomainSchema>;
const status = { subscriptionId: IdSchema, seq: DecimalSchema, accessEpoch: RevisionSchema };
export const StatusFrameSchema = z
  .discriminatedUnion("kind", [
    z.object({ ...status, kind: z.enum(["snapshot", "changed"]), object: RefSchema }).strict(),
    z.object({ ...status, kind: z.literal("revoked"), domain: RevocationDomainSchema }).strict(),
  ])
  .readonly();
export type StatusFrame = z.infer<typeof StatusFrameSchema>;
