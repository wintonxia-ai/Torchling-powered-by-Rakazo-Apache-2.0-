import { z } from "zod";
import { goalCommand, goalDraft } from "./goals/goals.js";

const id = z.uuid().toLowerCase(),
  version = z.int32().positive();
const text = (n: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(n)
    .refine((v) => !v.includes("\0"));
export const wave5Standard = text(1000).refine(
  (v) =>
    !/^(?:待定|待补充|待确认|暂无|无|默认|tbd|todo|n\/a|[-.。…]+)$/i.test(v.replace(/\s/g, "")),
);
const criterion = z.strictObject({
  criterionKey: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/),
  title: text(200),
  evidenceRequirement: wave5Standard,
  requiredWorkIds: z.array(id).max(100).default([]),
  required: z.literal(true).optional(),
});
const criteria = z
  .array(criterion)
  .min(1)
  .max(64)
  .refine((a) => new Set(a.map((x) => x.criterionKey)).size === a.length);
const milestone = z.strictObject({
  id: id.optional(),
  title: text(160),
  plannedLocalDate: z.iso.date(),
  spaceTz: text(80),
  linkedWorkIds: z.array(id).max(100).default([]),
  checklist: z.array(text(500)).max(50).default([]),
  ownerUserId: text(160).nullable().default(null),
});
const draft = goalDraft.extend({ metric: wave5Standard });
const fields = {
  draft,
  criteria: criteria.optional(),
  milestones: z.array(milestone).max(50).optional(),
};
export const wave5GoalCommand = z.discriminatedUnion("action", [
  goalCommand.options[0].extend(fields),
  goalCommand.options[1].extend(fields),
  goalCommand.options[2],
  goalCommand.options[3].extend({ status: z.enum(["active", "paused"]) }),
  goalCommand.options[4],
  goalCommand.options[5].extend({ criteria: wave5Standard, reviewerId: text(160) }),
]);
export const wave5GoalSupplement = z.strictObject({
  requestId: id,
  expectedRevision: version,
  expectedCriteriaVersion: version,
  criteria,
  milestones: z.array(milestone).max(50).optional(),
  threadId: text(160),
  diffSummary: text(4000),
});
const artifact = {
  artifactRef: text(1024),
  artifactVersion: text(200),
  contentDigest: z.string().regex(/^[a-f0-9]{64}$/),
};
export const wave5GoalEvidence = z
  .strictObject({
    criterionId: id,
    criteriaVersion: version,
    ...artifact,
    sourceWorkId: id.optional(),
    sourceDeliveryId: id.optional(),
    sourceCwfDeliveryId: id.optional(),
    sourceDispatchId: text(160).optional(),
    sourceAttemptId: id.optional(),
    slotKey: text(160).optional(),
  })
  .refine(
    (x) =>
      !(x.sourceDeliveryId && x.sourceCwfDeliveryId) &&
      (!x.sourceDeliveryId || !!x.sourceWorkId) &&
      !x.sourceAttemptId === !x.sourceDispatchId &&
      (!x.sourceDispatchId ||
        !!(x.sourceWorkId && x.slotKey && (x.sourceDeliveryId || x.sourceCwfDeliveryId))),
  );
export const wave5Withdraw = z.strictObject({ reason: text(1000), evidenceVersion: version });
export const wave5Verification = z.strictObject({
  requestId: id,
  evidenceId: id,
  evidenceVersion: version,
  decision: z.enum(["passed", "rejected"]),
  reason: text(1000),
});
export const wave5GoalComplete = z.strictObject({
  requestId: id,
  expectedGoalRevision: version,
  expectedCriteriaVersion: version,
  requiredTasks: z.array(
    z.strictObject({
      workId: id,
      currentDeliveryId: id,
      reviewDecision: z.literal("approve"),
      criteriaVersion: version,
    }),
  ),
  criteriaDecisions: z.array(
    z.strictObject({
      criterionId: id,
      evidenceId: id,
      evidenceVersion: version,
      verificationId: id,
      decisionVersion: version,
    }),
  ),
});
export type Wave5GoalComplete = z.infer<typeof wave5GoalComplete>;
export type Wave5GoalCommand = z.infer<typeof wave5GoalCommand>;
export type Wave5GoalSupplement = z.infer<typeof wave5GoalSupplement>;
export type Wave5GoalEvidence = z.infer<typeof wave5GoalEvidence>;
export type Wave5CompletionSnapshot = {
  ok: true;
  goalId: string;
  goalNo: string;
  snapshotId: string;
  previousGoalRevision: number;
  goalRevision: number;
  criteriaVersion: number;
  serverFullSetVerified: true;
  manifestDigest: string;
  completedBy: string;
  remindersStopped: true;
  replayed: boolean;
};
