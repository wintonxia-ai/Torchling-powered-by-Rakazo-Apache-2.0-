import { z } from "zod";

const id = z.uuid().toLowerCase(),
  version = z.int32().positive(),
  zone = z.string().trim().min(1).max(80);
export const wave5ScheduleQuery = z.strictObject({
  viewerTz: zone.default("UTC"),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  spaceId: z.string().optional(),
});
const due = z
  .strictObject({ dueLocalDate: z.iso.date().nullable(), dueSpaceTz: zone.nullable() })
  .refine((x) => !!x.dueLocalDate === !!x.dueSpaceTz);
const local = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/),
  offset = z.string().regex(/^[+-]\d{2}:\d{2}$/);
const block = z.union([
  z.strictObject({ execStartUtc: z.iso.datetime(), execEndUtc: z.iso.datetime(), execTz: zone }),
  z.strictObject({
    execStartLocal: local,
    execEndLocal: local,
    execTz: zone,
    startOffset: offset.optional(),
    endOffset: offset.optional(),
  }),
  z.strictObject({ execStartUtc: z.null(), execEndUtc: z.null(), execTz: z.null() }),
]);
const object = { objectId: id, baseDateVersion: version };
export const wave5Move = z.discriminatedUnion("fieldKind", [
  z.strictObject({
    ...object,
    objectType: z.literal("task"),
    fieldKind: z.literal("due_date"),
    after: due,
  }),
  z.strictObject({
    ...object,
    objectType: z.literal("task"),
    fieldKind: z.literal("exec_block"),
    after: block,
  }),
  z.strictObject({
    ...object,
    objectType: z.literal("goal"),
    fieldKind: z.literal("goal_due"),
    after: due,
  }),
  z.strictObject({
    ...object,
    objectType: z.literal("milestone"),
    fieldKind: z.literal("milestone_date"),
    after: z.strictObject({ plannedLocalDate: z.iso.date(), spaceTz: zone }),
  }),
]);
export const wave5MoveChoice = z.enum(["move_no_risk", "move_with_risk", "goal_due_confirmed"]);
export const wave5Confirm = z.strictObject({
  batchRequestId: id,
  items: z
    .array(
      z.strictObject({
        itemSeq: version,
        previewToken: z.string().max(12000),
        choice: z.union([wave5MoveChoice, z.enum(["cancel", "ai_replan_proposal"])]),
      }),
    )
    .min(1)
    .max(32),
});
export type Wave5Move = z.infer<typeof wave5Move>;
export type Wave5Confirm = z.infer<typeof wave5Confirm>;
export type Wave5ViewerSegment = {
  viewerDate: string;
  segmentStartUtc: string;
  segmentEndUtc: string;
  countedOnceKey: string;
};
export type Wave5ReminderResult = {
  state: "sent" | "invalidated" | "reconciling" | "scheduled";
  replayed?: boolean;
  action?: "query_channel_receipt_before_any_retry";
};
