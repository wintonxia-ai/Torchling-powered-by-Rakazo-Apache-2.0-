import { z } from "zod";
import { PersonalitySixDimsSchema } from "./client.js";
import {
  CountSchema,
  DigestSchema,
  IdSchema,
  RefListSchema,
  RefSchema,
  RevisionSchema,
  StageAVersionSchema,
  TextSchema,
} from "./common.js";
import { ActivationSchema } from "./position.js";
export const PositionDebugMetricsSchema = z
  .object({
    active: z
      .object({ primary: RefSchema, additions: RefListSchema })
      .strict()
      .readonly()
      .nullable(),
    activationReason: z.union([ActivationSchema, z.enum(["none", "unknown"])]),
    injectedText: TextSchema.nullable(),
    positionTokens: z
      .object({ value: CountSchema, basis: z.enum(["provider", "tokenizer", "estimate"]) })
      .strict()
      .readonly()
      .nullable(),
    duplicateCount: CountSchema.nullable(),
    cacheHitTokens: CountSchema.nullable(),
    compression: z.enum(["same", "different", "notRun", "versionChanged", "unknown"]),
    usedLockedVersion: z.boolean().nullable(),
  })
  .strict()
  .readonly();
export type PositionDebugMetrics = z.infer<typeof PositionDebugMetricsSchema>;
export const DebugPersonaSchema = z
  .strictObject({
    id: TextSchema.nullable(),
    name: TextSchema.nullable(),
    modeName: TextSchema,
    modeRevision: RevisionSchema,
    dims: PersonalitySixDimsSchema,
    injectedChars: CountSchema,
    digest: DigestSchema,
    layer1Injected: z.boolean(),
  })
  .readonly();
export const VisionBridgeAuditSchema = z
  .object({
    status: z.enum(["bridged", "no_vision_model", "failed"]),
    bridgeProvider: TextSchema.optional(),
    bridgeModel: TextSchema.optional(),
    imageCount: CountSchema,
    outputChars: CountSchema.optional(),
    wireDigest: DigestSchema.optional(),
  })
  .strict()
  .readonly();
export type VisionBridgeAudit = z.infer<typeof VisionBridgeAuditSchema>;
export const DebugRecordSchema = z
  .object({
    v: StageAVersionSchema,
    replyId: IdSchema,
    turnId: IdSchema,
    inferenceId: IdSchema,
    runId: IdSchema.optional(),
    ordinal: CountSchema,
    entry: z.enum(["management", "bubble"]),
    observation: z.enum(["blocked", "unverified", "sent"]),
    missingPosition: z.boolean(),
    reason: TextSchema.nullable(),
    metrics: PositionDebugMetricsSchema,
    persona: DebugPersonaSchema.nullable().optional(),
    visionBridge: VisionBridgeAuditSchema.optional(),
  })
  .strict()
  .readonly();
export type DebugRecord = z.infer<typeof DebugRecordSchema>;
