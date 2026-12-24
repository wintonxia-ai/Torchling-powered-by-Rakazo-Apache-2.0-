import { z } from "zod";
import {
  CountSchema,
  DescriptionSchema,
  DigestSchema,
  IdSchema,
  RefListSchema,
  RefSchema,
  RevisionSchema,
  UtcSchema,
} from "./common.js";
export const EffectSchema = z
  .object({
    operationId: IdSchema,
    action: IdSchema,
    target: RefSchema,
    contentDigest: DigestSchema,
    count: CountSchema,
    bytes: CountSchema,
    reversible: z.boolean(),
    approvalId: IdSchema.optional(),
  })
  .strict()
  .readonly();
export type Effect = z.infer<typeof EffectSchema>;
// An opaque target reference, never a local path, command or diff body.
export const WriteEffectSchema = z.strictObject({
  ...EffectSchema.unwrap().shape,
  action: z.enum(["file", "command"]),
  approvalId: z.uuid(),
  operationId: z.uuid(),
  target: RefSchema.unwrap().extend({ id: z.union([z.uuid(), DigestSchema]) }),
  count: z.int().positive().max(5),
  bytes: CountSchema.max(10485760),
});
export const GateSchema = z
  .object({ result: z.enum(["pass", "deny", "ask", "skipped"]), reason: DescriptionSchema })
  .strict()
  .readonly();
export type Gate = z.infer<typeof GateSchema>;
export const PermissionFourLayerCheckSchema = z
  .object({
    layers: z.tuple([GateSchema, GateSchema, GateSchema, GateSchema]).readonly(),
    allowed: z.boolean(),
    reason: DescriptionSchema,
    nextAction: DescriptionSchema.nullable(),
    decision: z.enum(["allow", "deny", "confirm"]),
    actorMode: z.enum(["delegate", "position"]),
    action: EffectSchema,
    policyRev: RevisionSchema,
    resourceRevs: RefListSchema,
    validUntil: UtcSchema,
  })
  .strict()
  .refine(
    ({ layers, allowed, decision }) =>
      allowed === (decision === "allow") &&
      (decision === "deny" ||
        (layers.slice(0, 3).every((g) => g.result === "pass") &&
          layers[3].result === (allowed ? "pass" : "ask"))),
    "Inconsistent permission decision",
  )
  .readonly();
export type PermissionFourLayerCheck = z.infer<typeof PermissionFourLayerCheckSchema>;
