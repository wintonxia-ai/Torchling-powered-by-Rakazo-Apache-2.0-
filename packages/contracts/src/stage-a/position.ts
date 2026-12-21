import { z } from "zod";
import {
  CountSchema,
  DescriptionSchema,
  DigestSchema,
  IdListSchema,
  RefSchema,
  TextSchema,
  unique,
} from "./common.js";

const entries = z.array(DescriptionSchema).min(1).readonly();
const skill = z.object({ name: DescriptionSchema, purpose: DescriptionSchema }).strict().readonly();
export const PositionSixFieldsSchema = z
  .tuple([DescriptionSchema, entries, entries, entries, z.array(skill).readonly(), TextSchema])
  .readonly();
export type PositionSixFields = z.infer<typeof PositionSixFieldsSchema>;
export const ActivationSchema = z.enum([
  "default",
  "professional",
  "composite",
  "inFlight",
  "single",
  "explicit",
]);
export type Activation = z.infer<typeof ActivationSchema>;
const addition = z
  .object({
    appointment: RefSchema,
    position: RefSchema,
    dutyIds: IdListSchema.refine((ids) => ids.length > 0),
  })
  .strict()
  .readonly();
export const PositionPinSchema = z
  .object({
    primary: RefSchema,
    appointment: RefSchema,
    reason: ActivationSchema,
    six: PositionSixFieldsSchema,
    additions: z.array(addition).readonly(),
    locked: z.boolean(),
    contentDigest: DigestSchema,
    length: CountSchema,
    limit: CountSchema.positive(),
  })
  .strict()
  .refine(
    (p) =>
      p.length <= p.limit &&
      unique([p.primary.id, ...p.additions.map((a) => a.position.id)]) &&
      unique([p.appointment.id, ...p.additions.map((a) => a.appointment.id)]) &&
      (p.reason !== "inFlight" || p.locked),
    "Invalid position pin",
  )
  .readonly();
export type PositionPin = z.infer<typeof PositionPinSchema>;
