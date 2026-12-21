import { z } from "zod";
import { externalWriteback } from "./external-ai-org/decisions.js";

const field = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[^\P{Cc}\t\n\r]|\p{Surrogate}/u.test(s));
const key = field(160).refine((s) => !/\p{Cc}/u.test(s));
const count = z.number().int().nonnegative();
const version = z.number().int().positive();
export const DecisionKeySchema = field(128).refine((s) => s.length >= 8);
export const WorkDecisionOptionSchema = z.strictObject({ label: field(80), summary: field(240) });
const options = z
  .array(WorkDecisionOptionSchema)
  .min(2, "必须至少提供 2 个明确对比方案")
  .max(4)
  .refine(
    (xs) => new Set(xs.map((x) => x.label.toLowerCase())).size === xs.length,
    "各方案标题不得重复",
  );
export const WorkRequestDecisionInputSchema = z
  .strictObject({
    workItemId: z.uuid().optional(),
    workflowRunId: z.uuid().optional(),
    workflowNodeId: key.optional(),
    targetUserId: key.optional(),
    question: field(140),
    context: field(1200),
    options,
    recommendedIndex: count,
    idempotencyKey: DecisionKeySchema.optional(),
  })
  .refine((v) => v.recommendedIndex < v.options.length, {
    path: ["recommendedIndex"],
    message: "推荐项必须指向有效方案",
  })
  .refine((v) => !v.workflowNodeId || !!v.workflowRunId, {
    path: ["workflowNodeId"],
    message: "指定 workflowNodeId 时必须同时提供 workflowRunId",
  });
export const AnswerWorkDecisionInputSchema = z
  .strictObject({
    expectedVersion: version,
    disclaimerAcknowledged: z.boolean().optional(),
    selectedOptionIndex: count.max(3).nullish(),
    customReply: field(1200).nullish(),
  })
  .refine((v) => v.selectedOptionIndex != null || !!v.customReply, "请选方案或填写补充说明");
const ids = z.array(key).min(1).max(40).optional();
export const WorkDecisionQuerySchema = z
  .strictObject({
    status: z.enum(["open", "all"]).default("open"),
    mine: z.enum(["true", "false"]).default("true"),
    spaceId: ids,
    workItemId: z.uuid().optional(),
    threadId: key.optional(),
    messageId: ids,
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: field(300).optional(),
  })
  .refine((q) => !q.messageId || !!q.threadId);
export const WorkDecisionSummarySchema = z.strictObject({
  decisionId: z.uuid(),
  question: field(140),
  recommendedIndex: count.max(3),
  optionCount: count.min(2).max(4),
  targetUserId: key,
  createdAt: z.string(),
  version,
});
const ref = z.strictObject({ id: key, name: z.string() });
export const WorkDecisionRecordSchema = z.strictObject({
  externalWriteback: externalWriteback.nullish(),
  decisionId: z.uuid(),
  orgId: key,
  spaceId: key,
  spaceName: z.string(),
  workItemId: z.uuid(),
  taskNo: z.string(),
  workTitle: z.string(),
  workflowRunId: z.uuid().nullable(),
  workflowNodeId: key.nullable(),
  source: z.strictObject({
    hostKind: z.enum([
      "workbench",
      "service_message",
      "managed_group",
      "native_group",
      "supervision",
    ]),
    threadId: key,
    messageId: key,
    botId: key,
    groupId: key.nullable(),
    assignmentId: key.nullable(),
  }),
  requesterBot: ref.extend({ color: z.string().nullable(), avatarSet: z.string().nullable() }),
  targetUser: ref,
  question: field(140),
  context: field(1200),
  options,
  recommendedIndex: count.max(3),
  status: z.enum(["open", "answered", "superseded", "canceled"]),
  selectedOptionIndex: count.max(3).nullable(),
  customReply: field(1200).nullable(),
  answeredBy: key.nullable(),
  answeredAt: z.string().nullable(),
  version,
  canAnswer: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  receiptMessageId: key.nullable(),
  continuationRunId: key.nullable(),
});
export const WorkDecisionListSchema = z.strictObject({
  ok: z.literal(true),
  counts: z.strictObject({ open: count, mineOpen: count, answered: count, total: count }),
  items: z.array(WorkDecisionRecordSchema),
  nextCursor: z.string().nullable(),
});
export const AnswerWorkDecisionResultSchema = z.strictObject({
  ok: z.literal(true),
  replayed: z.boolean(),
  decision: WorkDecisionRecordSchema,
  work: z.strictObject({
    workId: z.uuid(),
    taskNo: z.string(),
    businessState: z.string(),
    executionState: z.string(),
    remainingOpenDecisions: count,
  }),
  continuation: z.strictObject({
    status: z.enum(["enqueued", "pending"]),
    runId: key.nullable(),
    receiptMessageId: key.nullable(),
    workflowResumed: z.boolean(),
    reason: z
      .enum(["work_not_active", "remaining_open_decisions", "workflow_not_resumed"])
      .optional(),
  }),
});
export type WorkRequestDecisionInput = z.infer<typeof WorkRequestDecisionInputSchema>;
export type AnswerWorkDecisionInput = z.infer<typeof AnswerWorkDecisionInputSchema>;
export type WorkDecisionQuery = z.infer<typeof WorkDecisionQuerySchema>;
export type WorkDecisionOption = z.infer<typeof WorkDecisionOptionSchema>;
export type WorkDecisionSummary = z.infer<typeof WorkDecisionSummarySchema>;
export type WorkDecisionRecord = z.infer<typeof WorkDecisionRecordSchema>;
export type WorkDecisionList = z.infer<typeof WorkDecisionListSchema>;
export type AnswerWorkDecisionResult = z.infer<typeof AnswerWorkDecisionResultSchema>;
