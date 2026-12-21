import { z } from "zod";
import { draftRegistry } from "./drafts.js";
import { etag, externalId, pageContext } from "./protocol.js";

export const terminalStatus = z.enum(["succeeded", "failed", "canceled"]);
export const jobStatus = z.enum(["queued", "running", ...terminalStatus.options]);
const common = {
  sessionId: z.uuid(),
  projectId: externalId,
  schemeId: externalId.optional(),
  baseVersion: etag,
  pageContext: pageContext.optional(),
  requestId: z.uuid().optional(),
};
export const submitExternalJob = z.discriminatedUnion("jobType", [
  z.strictObject({ ...common, jobType: z.literal("simulation") }),
  z.strictObject({ ...common, jobType: z.literal("pdf_parse"), attachmentId: externalId }),
]);
export type SubmitExternalJob = z.infer<typeof submitExternalJob>;
export const jobAccepted = z.strictObject({
  jobId: z.uuid(),
  status: z.literal("queued"),
  estimatedSec: z.int().positive(),
  sessionId: z.uuid(),
  targetResourceId: externalId,
  baseVersion: etag,
});
export const jobState = z.strictObject({
  jobId: z.uuid(),
  status: jobStatus,
  progressPercent: z.int().min(0).max(100),
  estimatedSec: z.int().positive(),
  error: externalId.nullable(),
});
export const cancelJobBody = z.strictObject({ reason: z.string().max(200).optional() });
export const cancelJobResult = z.strictObject({
  jobId: z.uuid(),
  status: terminalStatus,
  canceled: z.boolean(),
});
export const simulationReport = z.strictObject({
  draftId: z.uuid(),
  schemaId: z.literal("nx.simulation_report.v1"),
  schemaVersion: z.literal("1.0.0"),
  applyMode: z.literal("memory_preview_only"),
  summary: z.string().min(1).max(2000),
  data: z.union([draftRegistry["nx.simulation_report.v1"].shape.payload, z.strictObject({})]),
});
export const parsedDocument = z
  .strictObject({
    attachmentId: externalId,
    totalPages: z.int().positive(),
    summary: z.string().min(1).max(4000),
    pages: z
      .array(z.strictObject({ page: z.int().positive(), text: z.string().max(64000) }))
      .min(1)
      .max(2000),
  })
  .refine((v) => v.totalPages === v.pages.length && v.pages.every((p, i) => p.page === i + 1));
export type ExternalJobPayload = z.infer<typeof simulationReport> | z.infer<typeof parsedDocument>;
const completion = {
  jobId: z.uuid(),
  clientId: externalId,
  extTenantId: externalId,
  extUserId: externalId,
  projectId: externalId,
  sessionId: z.uuid(),
  baseVersion: etag,
  completedAt: z.iso.datetime({ offset: true }),
};
export const jobComplete = z.union([
  z.strictObject({
    ...completion,
    status: z.literal("succeeded"),
    resultType: z.literal("structured_draft"),
    payload: simulationReport,
    error: z.null(),
  }),
  z.strictObject({
    ...completion,
    status: z.literal("succeeded"),
    resultType: z.literal("document_chunks"),
    payload: parsedDocument,
    error: z.null(),
  }),
  z.strictObject({
    ...completion,
    status: z.literal("failed"),
    resultType: z.null(),
    payload: z.null(),
    error: externalId,
  }),
  z.strictObject({
    ...completion,
    status: z.literal("canceled"),
    resultType: z.null(),
    payload: z.null(),
    error: z.null(),
  }),
]);

export const inboundEventType = z.enum([
  "parttime.lead.submitted",
  "parttime.lead.resubmitted",
  "parking.lease.submitted",
  "asset.pack.submitted",
  "microgrid.control.requested",
]);
export const inboundEvent = z
  .strictObject({
    eventId: z.uuid(),
    eventType: inboundEventType,
    jti: z.uuidv4().optional(),
    extTenantId: externalId,
    extUserId: externalId,
    resourceId: externalId,
    resourceVersion: etag,
    occurredAt: z.iso.datetime({ offset: true }),
    summary: z.string().min(1).max(2000),
    payload: z.looseObject({ projectId: externalId.optional(), leadId: externalId.optional() }),
  })
  .refine((v) => !v.eventType.startsWith("parttime.") || v.extTenantId === "nx_pool_parttime");
export type InboundEvent = z.infer<typeof inboundEvent>;
const signature = z.string().regex(/^ed25519=[\w-]{86}$/);
const timestamp = z.string().regex(/^\d{1,12}$/);
export const inboundHeaders = z.strictObject({
  "X-Nexus-Key-Id": externalId,
  "X-Nexus-Timestamp": timestamp,
  "X-Nexus-Signature": signature,
  "Idempotency-Key": z.uuid(),
});
export const callbackHeaders = z.strictObject({
  "X-Torchling-Key-Id": externalId,
  "X-Torchling-Timestamp": timestamp,
  "X-Torchling-Signature": signature,
  "Idempotency-Key": z.union([
    z.templateLiteral([z.uuid(), ":", z.string().regex(/^[a-f0-9]{64}$/)]),
    z.templateLiteral([z.enum(["decision", "microgrid"]), ":", z.uuid()]),
  ]),
  "If-Match": z
    .string()
    .regex(/^"[^"'\p{Cc}]{1,64}"$/u)
    .optional(),
});
export function noPrecheckedDisclaimer(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (!value || typeof value !== "object") return true;
  return Object.entries(value).every(
    ([k, v]) => k !== "disclaimerPreChecked" && noPrecheckedDisclaimer(v, depth + 1),
  );
}
