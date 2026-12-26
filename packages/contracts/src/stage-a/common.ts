import { z } from "zod";

export const StageAVersionSchema = z.literal(1);
export const IdSchema = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[^\s\p{Cc}]+$/u);
export type Id = z.infer<typeof IdSchema>;
export const DecimalSchema = z.string().regex(/^(0|[1-9][0-9]*)$/);
export const RevisionSchema = DecimalSchema;
export type Revision = z.infer<typeof RevisionSchema>;
export const DigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const CountSchema = z.number().int().nonnegative();
export const UtcSchema = z.iso.datetime();
export const TextSchema = z
  .string()
  .max(65536)
  .refine(
    (value) => !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value),
    "Invalid text encoding",
  );
export const DescriptionSchema = TextSchema.min(1);
export const RefSchema = z
  .object({ id: IdSchema, rev: RevisionSchema, digest: DigestSchema })
  .strict()
  .readonly();
export type Ref = z.infer<typeof RefSchema>;
export const ScopeSchema = z
  .object({
    orgId: IdSchema,
    spaceId: IdSchema,
    userId: IdSchema,
    botId: IdSchema,
    threadId: IdSchema,
    channel: z.enum([
      "native",
      "service",
      "group",
      "supervision",
      "consult",
      "workflow",
      "local",
      "live_meeting",
    ]),
  })
  .strict()
  .readonly();
export type Scope = z.infer<typeof ScopeSchema>;
export const TraceSchema = z
  .object({
    messageId: IdSchema,
    turnId: IdSchema,
    inferenceId: IdSchema,
    parentInferenceId: IdSchema.optional(),
    workId: IdSchema.optional(),
    dispatchId: IdSchema.optional(),
    runId: IdSchema,
    stepId: IdSchema,
    requestId: IdSchema,
  })
  .strict()
  .refine(
    (t) => Boolean(t.workId) === Boolean(t.dispatchId) && t.parentInferenceId !== t.inferenceId,
    "Invalid dispatch or inference lineage",
  )
  .readonly();
export type Trace = z.infer<typeof TraceSchema>;

export function unique<T>(values: readonly T[]) {
  return new Set(values).size === values.length;
}
export const IdListSchema = z.array(IdSchema).refine(unique, "Duplicate identifier").readonly();
export const RefListSchema = z
  .array(RefSchema)
  .refine((rows) => unique(rows.map((row) => row.id)), "Duplicate resource")
  .readonly();
export function sameRef(a: Ref, b: Ref) {
  return a.id === b.id && a.rev === b.rev && a.digest === b.digest;
}
export const ScopedRefSchema = z
  .object({ orgId: IdSchema, spaceId: IdSchema, domain: IdSchema, ref: RefSchema })
  .strict()
  .readonly();
export type ScopedRef = z.infer<typeof ScopedRefSchema>;
// The expected record must come from the service's current authorized lookup.
export function referenceFor(expected: ScopedRef) {
  const pinned = ScopedRefSchema.parse(expected);
  return ScopedRefSchema.refine(
    (value) =>
      value.orgId === pinned.orgId &&
      value.spaceId === pinned.spaceId &&
      value.domain === pinned.domain &&
      sameRef(value.ref, pinned.ref),
    "Wrong resource scope, revision or digest",
  );
}

export const RejectionSchema = z
  .object({
    code: IdSchema,
    reason: DescriptionSchema,
    nextAction: DescriptionSchema,
    expectedRevision: RevisionSchema.optional(),
    safeToRetry: z.boolean(),
    receiptRef: RefSchema.optional(),
  })
  .strict()
  .readonly();
export type Rejection = z.infer<typeof RejectionSchema>;

const operationKey = { orgId: IdSchema, actor: IdSchema, operationId: IdSchema, action: IdSchema };
export const OperationKeySchema = z.object(operationKey).strict().readonly();
export type OperationKey = z.infer<typeof OperationKeySchema>;
export const OperationSchema = z
  .object({ ...operationKey, rootId: IdSchema, digest: DigestSchema })
  .strict()
  .readonly();
export type Operation = z.infer<typeof OperationSchema>;
// Reauthorize before deduplication. A replay returns the first receipt, never a second settlement.
// Reusing the four-part key with a different digest is a conflict (409).
export const OperationTransitionSchema = z
  .object({
    kind: z.enum(["redelivery", "newAttempt"]),
    previous: OperationSchema,
    current: OperationSchema,
  })
  .strict()
  .refine(
    ({ previous: a, current: b, kind }) =>
      a.orgId === b.orgId &&
      a.actor === b.actor &&
      a.action === b.action &&
      a.rootId === b.rootId &&
      (kind === "redelivery"
        ? a.operationId === b.operationId && a.digest === b.digest
        : a.operationId !== b.operationId),
    "Invalid operation replay or billing root",
  )
  .readonly();
export type OperationTransition = z.infer<typeof OperationTransitionSchema>;
