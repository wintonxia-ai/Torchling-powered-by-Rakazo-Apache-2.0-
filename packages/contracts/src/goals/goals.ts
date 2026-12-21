import { z } from "zod";

export const goalStates = ["active", "paused", "achieved"] as const;
export const goalCadences = ["on-demand", "daily", "weekly", "monthly", "quarterly"] as const;
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[\0\p{Surrogate}]/u.test(v));
export const goalDraft = z.strictObject({
  title: text(200),
  vision: text(4000),
  metric: text(1000).refine((v) => /\p{Nd}/u.test(v)),
  cadence: z.enum(goalCadences),
  botId: text(160),
});
const target = { id: z.uuid(), revision: z.int32().positive() };
export const goalCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), id: z.uuid(), draft: goalDraft }),
  z.strictObject({ action: z.literal("edit"), ...target, draft: goalDraft }),
  z.strictObject({
    action: z.literal("note"),
    ...target,
    noteId: z.uuid().optional(),
    body: text(4000),
  }),
  z.strictObject({ action: z.literal("transition"), ...target, status: z.enum(goalStates) }),
  z.strictObject({ action: z.literal("attach"), ...target, workId: z.uuid() }),
  z.strictObject({
    action: z.literal("split"),
    ...target,
    title: text(200),
    deliverable: text(4000),
    confirmId: z.uuid(),
    botId: text(160),
    confirmReassignment: z.boolean(),
  }),
]);
export type GoalCommand = z.infer<typeof goalCommand>;
export type GoalDraft = z.infer<typeof goalDraft>;
export type GoalStatus = (typeof goalStates)[number];
export type GoalSummary = GoalDraft & {
  id: string;
  revision: number;
  status: GoalStatus;
  updatedAt: string;
  achievedAt: string | null;
  total: number;
  completed: number;
  latest: string | null;
};
export type GoalDetail = GoalSummary & {
  rounds: {
    id: string;
    number: number;
    title: string;
    state: "open" | "pending_review" | "returned" | "approved";
    bot: string;
  }[];
  notes: { id: string; body: string; createdAt: string }[];
};
export type GoalDirectory = {
  spaceId: string;
  kind: "private" | "project" | "ai-organization";
  bots: { id: string; name: string }[];
  defaultBotId: string | null;
  goals: GoalSummary[];
};
