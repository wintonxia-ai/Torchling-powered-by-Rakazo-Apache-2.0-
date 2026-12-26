import { z } from "zod";
import { text, timeInput, timeZone } from "./torchling-wave5-schedule.js";

const id = text(160).pipe(z.string().min(1));
export const specification = z.strictObject({
  objective: text(4000).default(""),
  scope: text(4000).default(""),
  deliverable: text(4000).default(""),
  criteria: text(4000).default(""),
});
const statusNote = text(240)
  .refine((s) => !/[\p{Cc}\u2028\u2029]/u.test(s))
  .optional();
const progress = {
  statusNote,
  parked: z.boolean().optional(),
  followupRoutineId: id.nullable().optional(),
  dueAt: timeInput.nullish(),
};
export const quickUpdate = z
  .strictObject({ ...progress, timeZone: timeZone.optional(), spaceId: id.optional() })
  .refine((fields) =>
    [
      fields.statusNote,
      fields.parked,
      fields.followupRoutineId,
      fields.dueAt,
      fields.timeZone,
    ].some((v) => v !== undefined),
  );
export type QuickUpdate = z.infer<typeof quickUpdate>;
export const quickInput = z.strictObject({
  requestId: z.uuid(),
  spaceId: id.optional(),
  title: text(200).pipe(z.string().min(1)),
  assigneeId: id,
  reviewerId: id.optional(),
  ...progress,
  timeZone,
  botId: id.optional(),
  decisionId: z.uuid().optional(),
  liveMeetingDecisionId: z.uuid().optional(),
  specification: specification.optional(),
});
export const quickAction = z.strictObject({
  action: z.enum(["submit", "approve", "return", "complete", "reopen"]),
});
export type QuickInput = z.infer<typeof quickInput>;
type Person = { id: string; name: string };
export type QuickOptions = {
  me: Person;
  people: Person[];
  bots: (Person & { executable: boolean; kind: string })[];
};
export type QuickFields = {
  quick: true;
  assignee: Person;
  creator: Person;
  reviewer: Person;
  needsMe: boolean;
  dueAt: string | null;
  statusNote: string;
  parked: boolean;
  followupRoutineId: string | null;
  isPersonalLightweight: boolean;
  dueSpaceTz: string;
  decisionId: string | null;
  aiWorkId: string | null;
  specification: z.infer<typeof specification>;
};
