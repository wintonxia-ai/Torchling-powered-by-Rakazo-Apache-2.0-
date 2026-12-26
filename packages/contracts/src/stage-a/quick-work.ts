import { z } from "zod";
import { text, timeInput, timeZone } from "./torchling-wave5-schedule.js";

const id = text(160).pipe(z.string().min(1));
export const specification = z.strictObject({
  objective: text(4000).default(""),
  scope: text(4000).default(""),
  deliverable: text(4000).default(""),
  criteria: text(4000).default(""),
});
export const quickInput = z.strictObject({
  requestId: z.uuid(),
  spaceId: id.optional(),
  title: text(200).pipe(z.string().min(1)),
  assigneeId: id,
  reviewerId: id.optional(),
  dueAt: timeInput,
  timeZone,
  botId: id.optional(),
  decisionId: z.uuid().optional(),
  liveMeetingDecisionId: z.uuid().optional(),
  specification: specification.optional(),
});
export const quickAction = z.strictObject({ action: z.enum(["submit", "approve", "return"]) });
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
  dueAt: string;
  dueSpaceTz: string;
  decisionId: string | null;
  aiWorkId: string | null;
  specification: z.infer<typeof specification>;
};
