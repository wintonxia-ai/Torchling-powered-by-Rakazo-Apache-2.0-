import { z } from "zod";
import { documentAsset } from "./core.js";

export const maxUploadBytes = 536870912;
const positive = z.int().positive();
const key = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((v) => !/\p{Cc}/u.test(v));
export const uploadDigest = z.string().regex(/^[a-f0-9]{64}$/);
export const uploadTarget = z.strictObject({
  ownerKind: z.enum([
    "private_disk",
    "company_disk",
    "ai_org_disk",
    "project_disk",
    "group_chat",
    "direct_dialogue",
    "workbench_conversation",
    "public_bot_conversation",
    "bot_knowledge",
    "work_order",
    "work_delivery",
    "enterprise_standard",
    "ai_org_charter",
  ]),
  ownerObjectId: key,
  parent: z.uuid().nullish(),
  replyTo: key.nullish(),
  spaceId: key.optional(),
  conversationId: key.optional(),
  botId: key.optional(),
});
export const uploadInit = uploadTarget.extend({
  fileName: documentAsset.shape.fileName,
  expectedSizeBytes: positive.max(maxUploadBytes),
  expectedSha256: uploadDigest,
  preferredChunkSize: z.int().optional(),
  idempotencyKey: z.string().trim().min(8).max(128),
});
export type UploadInit = z.infer<typeof uploadInit>;
export function negotiateChunks(bytes: number, preferred = 8388608) {
  const n = positive.max(maxUploadBytes).parse(bytes);
  const minRequiredChunk = Math.max(524288, Math.ceil(n / 1024));
  const chunkSizeBytes = Math.min(16777216, Math.max(minRequiredChunk, z.int().parse(preferred)));
  return { chunkSizeBytes, totalChunks: Math.ceil(n / chunkSizeBytes) };
}
export const uploadStatus = z
  .strictObject({
    uploadId: z.uuid(),
    status: z.enum(["open", "aborted", "expired", "completed"]),
    fileName: documentAsset.shape.fileName,
    expectedSizeBytes: positive.max(maxUploadBytes),
    expectedSha256: uploadDigest,
    chunkSizeBytes: z.int().min(524288).max(16777216),
    totalChunks: positive.max(1024),
    receivedChunks: z.array(z.int().min(0).max(1023)).max(1024),
    missingChunkCount: z.int().min(0).max(1024),
    dedupScope: z.literal("caller_authorized_target_only"),
    dedupMatchedDocId: z.uuid().nullable(),
    expiresAt: z.iso.datetime(),
    docId: z.uuid().optional(),
    revisionId: z.uuid().optional(),
  })
  .refine(
    (s) =>
      s.totalChunks === Math.ceil(s.expectedSizeBytes / s.chunkSizeBytes) &&
      s.receivedChunks.every(
        (i, n) => i < s.totalChunks && (n === 0 || i > (s.receivedChunks[n - 1] ?? -1)),
      ) &&
      s.missingChunkCount === s.totalChunks - s.receivedChunks.length &&
      (s.status === "completed") === !!s.docId,
  );
export const baseOfficeRevision = z.strictObject({
  baseRevisionId: z.uuid(),
  baseEtag: z.string().min(1).max(128),
});
export const cellRange = z
  .string()
  .regex(/^[^!\\/?*[\]:\p{Cc}]{1,31}![A-Z]{1,3}[1-9]\d{0,6}:[A-Z]{1,3}[1-9]\d{0,6}$/u);
export const sheetCell = z.strictObject({
  value: z.union([z.string().max(32767), z.number(), z.boolean(), z.null()]),
  formula: z.string().min(1).max(8192).optional(),
  comment: z.string().max(32767).nullable().optional(),
});
export const sheetPatch = baseOfficeRevision.extend({
  range: cellRange,
  rows: z.array(z.array(sheetCell).min(1).max(1024)).min(1).max(10000),
  csvMode: z.enum(["formula_text", "values"]).optional(),
});
export const presentationSlide = z.strictObject({
  title: z.string().max(500),
  body: z.array(z.string().max(4096)).max(200),
});
export const officeExport = z.strictObject({
  format: z.enum(["docx", "pptx", "pdf"]),
  paragraphs: z.array(z.string().max(32767)).max(5000).optional(),
  slides: z.array(presentationSlide).min(1).max(500).optional(),
});
export const referenceKind = z.enum([
  "private_bookmark",
  "file_space_folder",
  "work_order_input",
  "work_delivery_t32",
  "goal_evidence",
  "milestone",
  "workflow",
  "skill",
  "enterprise_standard_version",
  "ai_org_charter",
  "knowledge_source",
  "local_engineering",
]);
const referenceFields = {
  pinnedRevisionId: z.uuid(),
  targetKind: referenceKind,
  targetId: key,
  businessVersion: positive.nullish(),
  batchNo: positive.nullish(),
  relationKind: z.enum([
    "bookmark",
    "folder_entry",
    "input",
    "delivery",
    "evidence",
    "citation",
    "derived_from",
  ]),
};
export const referenceRequest = z
  .strictObject({ ...referenceFields, targetSpaceId: key.nullish() })
  .refine((r) => (r.targetKind === "private_bookmark") === !r.targetSpaceId)
  .refine(
    (r) =>
      r.targetKind !== "work_delivery_t32" ||
      !!(r.businessVersion && r.batchNo && r.relationKind === "delivery"),
  );
export type ReferenceRequest = z.infer<typeof referenceRequest>;
export const referenceBinding = z.strictObject({
  ...referenceFields,
  referenceId: z.uuid(),
  docId: z.uuid(),
  pinnedRevisionNo: positive,
  grantsDocumentReadAccess: z.literal(false),
});
export const scopedDeleteResult = z.strictObject({
  ok: z.literal(true),
  docId: z.uuid(),
  removedScopes: z.array(referenceKind),
  preservedReferencesCount: z.int().nonnegative(),
  globalAssetDeleted: z.literal(false),
  auditEventId: z.uuid(),
});
export const promotionIntent = z.strictObject({
  sourceRevisionId: z.uuid(),
  targetSpaceId: key,
  targetOwnerKind: z.enum(["company_disk", "project_disk", "ai_org_disk", "bot_knowledge"]),
  targetOwnerObjectId: key,
  action: z.enum(["promote_to_space", "promote_to_project", "promote_to_delivery"]),
  reason: z.string().trim().min(1).max(300),
});
export const promotionRequest = promotionIntent.extend({ confirmToken: z.string().max(256) });
export const wopiProvider = z.enum(["onlyoffice", "collabora"]);
export const wopiCallback = baseOfficeRevision.extend({
  provider: wopiProvider,
  docId: z.uuid(),
  ticketId: z.uuid(),
  action: z.literal("PutFile"),
  nonce: z.uuid(),
  timestamp: z.int(),
  scopeToken: z.string().regex(/^[\w-]{43}$/),
  bodyBase64: z.string().min(4).max(715827884),
});
export const wopiSlotStatus = z.strictObject({
  enabled: z.literal(false),
  provider: z.null(),
  fallbackPath: z.literal("docx_light_preview_and_native_convert"),
  acceptanceStatus: z.literal("dependency_unmet_optional_container_absent"),
});
export const wopiCallbackRefusal = z.strictObject({
  ok: z.literal(false),
  code: z.literal("TICKET_REVOKED"),
  provider: wopiProvider,
  docId: z.uuid(),
  fileName: documentAsset.shape.fileName,
  detectedMime: key,
  wopiEligible: z.literal(true),
  ticketId: z.uuid(),
  action: z.literal("PutFile"),
  signatureVerified: z.literal(true),
  revisionWritten: z.literal(false),
  message: z.string(),
  blockEventRecorded: z.literal(true),
});
