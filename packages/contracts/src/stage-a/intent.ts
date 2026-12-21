import { z } from "zod";
import {
  DescriptionSchema,
  DigestSchema,
  IdSchema,
  RefListSchema,
  RefSchema,
  unique,
} from "./common.js";
export const ConstraintSchema = z
  .object({
    id: IdSchema,
    requirement: DescriptionSchema,
    passWhen: DescriptionSchema,
    evidenceKind: DescriptionSchema,
  })
  .strict()
  .readonly();
export type Constraint = z.infer<typeof ConstraintSchema>;
export const ConstraintsSchema = z
  .array(ConstraintSchema)
  .refine((rows) => unique(rows.map((c) => c.id)))
  .readonly();
export const TriggerSchema = z.enum([
  "01",
  "02",
  "03",
  "04",
  "05",
  "06",
  "07",
  "08",
  "09",
  "10",
  "11",
  "12",
]);
export type Trigger = z.infer<typeof TriggerSchema>;
const finding = DescriptionSchema;
export const SixFindingsSchema = z
  .tuple([finding, finding, finding, finding, finding, finding])
  .readonly();
export type SixFindings = z.infer<typeof SixFindingsSchema>;
const review = {
  subject: RefSchema,
  basis: RefListSchema,
  reasons: z.array(TriggerSchema).refine(unique).readonly(),
  deltaDigest: DigestSchema,
  parent: RefSchema.optional(),
  reusedFrom: RefSchema.optional(),
  constraints: ConstraintsSchema,
};
export const IntentReviewDecisionSchema = z
  .discriminatedUnion("status", [
    z.object({ ...review, status: z.literal("exempt"), why: DescriptionSchema }).strict(),
    z
      .object({
        ...review,
        status: z.literal("pass"),
        findings: SixFindingsSchema,
        decisionRef: RefSchema,
      })
      .strict(),
    z
      .object({
        ...review,
        status: z.literal("revise"),
        findings: SixFindingsSchema,
        diff: RefSchema,
        nextDraft: RefSchema,
      })
      .strict(),
    z
      .object({
        ...review,
        status: z.literal("conflict"),
        findings: SixFindingsSchema,
        options: z.array(DescriptionSchema).min(2).readonly(),
        responsible: IdSchema.optional(),
        ruling: RefSchema.optional(),
      })
      .strict(),
  ])
  .readonly();
export type IntentReviewDecision = z.infer<typeof IntentReviewDecisionSchema>;
