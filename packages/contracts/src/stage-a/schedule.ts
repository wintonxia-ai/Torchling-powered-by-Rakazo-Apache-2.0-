import { z } from "zod";
import { PersonalitySixDimsSchema, PresetNameSchema } from "./client.js";
import {
  CountSchema,
  DecimalSchema,
  DescriptionSchema,
  IdListSchema,
  IdSchema,
  RefListSchema,
  RefSchema,
  RevisionSchema,
  ScopeSchema,
  StageAVersionSchema,
  sameRef,
  TraceSchema,
  UtcSchema,
  unique,
} from "./common.js";
import { PermissionFourLayerCheckSchema } from "./permission.js";
import { PositionPinSchema } from "./position.js";

export type { Level, PersonalitySixDims } from "./client.js";
export { LevelSchema, PersonalitySixDimsSchema, PresetNameSchema } from "./client.js";
export const StageAConfigSchema = z
  .object({
    v: StageAVersionSchema,
    policy: RefSchema,
    presets: z
      .array(
        z
          .object({ name: PresetNameSchema, source: RefSchema, dims: PersonalitySixDimsSchema })
          .strict()
          .readonly(),
      )
      .length(4)
      .refine((rows) => unique(rows.map((p) => p.name)))
      .readonly(),
  })
  .strict()
  .readonly();
export type StageAConfig = z.infer<typeof StageAConfigSchema>;
const resourceFields = {
  tokens: CountSchema,
  costMicros: DecimalSchema,
  currency: z.string().regex(/^[A-Z]{3}$/),
  steps: CountSchema,
  calls: CountSchema,
  elapsedMs: CountSchema,
  slots: CountSchema,
};
export const ResourcesSchema = z.object(resourceFields).strict().readonly();
export type Resources = z.infer<typeof ResourcesSchema>;
export const ActualResourcesSchema = z
  .object({
    tokens: CountSchema.nullable(),
    costMicros: DecimalSchema.nullable(),
    currency: resourceFields.currency.nullable(),
    steps: CountSchema.nullable(),
    calls: CountSchema.nullable(),
    elapsedMs: CountSchema.nullable(),
    slots: CountSchema.nullable(),
  })
  .strict()
  .readonly();
export type ActualResources = z.infer<typeof ActualResourcesSchema>;

// Trusted service boundary only. A dispatch must carry its durable receipt.
export const ExecutionContextSchema = z
  .object({
    v: StageAVersionSchema,
    scope: ScopeSchema,
    trace: TraceSchema,
    identity: RefSchema,
    position: PositionPinSchema.nullable(),
    purpose: z.enum(["chat", "work"]),
    goal: RefSchema.optional(),
    criteria: RefSchema.optional(),
    review: RefSchema.optional(),
    basis: RefListSchema,
    workflow: RefSchema.optional(),
    requiredEvidence: RefListSchema,
    skills: RefListSchema,
    permission: PermissionFourLayerCheckSchema,
    eligibleModels: RefListSchema,
    selectedModel: RefSchema.optional(),
    selectedPath: z.enum(["conversation", "nativeLocal", "remote", "legacyOrca"]),
    rootId: IdSchema,
    ancestors: IdListSchema,
    binding: RefSchema.optional(),
    authEpoch: RevisionSchema,
    dispatchReceipt: RefSchema.optional(),
  })
  .strict()
  .refine(
    (c) =>
      Boolean(c.trace.dispatchId) === Boolean(c.dispatchReceipt) &&
      (!c.selectedModel ||
        c.eligibleModels.some((m) => c.selectedModel && sameRef(m, c.selectedModel))) &&
      (c.purpose !== "work" || c.position !== null) &&
      (c.selectedPath !== "nativeLocal" || Boolean(c.binding)),
    "Invalid dispatch, model, position or binding",
  )
  .readonly();
export type ExecutionContext = z.infer<typeof ExecutionContextSchema>;
export const StepCandidateSchema = z
  .object({ id: IdSchema, requires: IdListSchema, mandatory: z.boolean() })
  .strict()
  .readonly();
export type StepCandidate = z.infer<typeof StepCandidateSchema>;
export const RuntimeSnapshotSchema = z
  .object({
    trace: TraceSchema,
    identity: RefSchema,
    primary: RefSchema.optional(),
    additions: RefListSchema,
    review: RefSchema.optional(),
    personalityRevision: RevisionSchema,
    personality: PersonalitySixDimsSchema,
    candidates: z.array(StepCandidateSchema).readonly(),
    chosen: IdListSchema,
    skipped: z
      .array(z.object({ id: IdSchema, reason: DescriptionSchema }).strict().readonly())
      .readonly(),
    ceilings: ResourcesSchema,
    reserved: ResourcesSchema,
    actual: ActualResourcesSchema,
    deadline: UtcSchema,
    limits: z.array(DescriptionSchema).readonly(),
    evidence: RefListSchema,
  })
  .strict()
  .refine((s) => {
    const ids = s.candidates.map((c) => c.id);
    const listed = [...s.chosen, ...s.skipped.map((c) => c.id)];
    const set = new Set(ids);
    return (
      unique(ids) &&
      unique(listed) &&
      listed.length === ids.length &&
      listed.every((id) => set.has(id)) &&
      s.candidates.every((c) => c.requires.every((id) => id !== c.id && set.has(id))) &&
      s.reserved.currency === s.ceilings.currency
    );
  }, "Inconsistent candidates or currency")
  .readonly();
export type RuntimeSnapshot = z.infer<typeof RuntimeSnapshotSchema>;
