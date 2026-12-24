import { z } from "zod";

export * from "./ai-primitives.js";
export type * from "./collaboration.js";
export const documentNamespace = z.enum([
  "torchling-attachments",
  "torchling-knowledge",
  "torchling-artifacts",
  "torchling-generated",
  "torchling-temp",
]);
export const documentPermission = z.enum(["read", "comment", "edit"]);
export type DocumentPermission = z.infer<typeof documentPermission>;
export const documentId = z.uuid();
const seq = z.int().positive();
const text = z.string().trim().min(1).max(160);
export const documentAsset = z.strictObject({
  docId: documentId,
  revisionId: documentId,
  revisionNo: seq,
  etag: z.string().min(8).max(128),
  fileName: z
    .string()
    .min(1)
    .max(200)
    .refine((v) => !/[\\/\p{Cc}]/u.test(v) && v !== "." && v !== ".."),
  ext: z.string().regex(/^[a-z0-9]{1,16}$/),
  detectedMime: text,
  sizeBytes: seq.max(536870912),
  namespace: documentNamespace,
  sourceLabel: text,
});
export type DocumentAsset = z.infer<typeof documentAsset>;
const unit = z.number().min(0).max(1);
const rect = z
  .strictObject({ x: unit, y: unit, w: unit.positive(), h: unit.positive() })
  .refine((r) => r.x + r.w <= 1 && r.y + r.h <= 1);
export const documentAnchor = z.discriminatedUnion("kind", [
  z
    .strictObject({
      kind: z.literal("heading_block"),
      blockId: text,
      headingPath: z.array(z.string().max(500)).max(32),
      startOffset: z.int().nonnegative().optional(),
      endOffset: z.int().nonnegative().optional(),
    })
    .refine((v) => v.endOffset === undefined || v.endOffset >= (v.startOffset ?? 0)),
  z
    .strictObject({
      kind: z.literal("text_lines"),
      startLine: seq,
      endLine: seq,
      startCol: seq.optional(),
      endCol: seq.optional(),
    })
    .refine(
      (v) =>
        v.endLine >= v.startLine &&
        (v.startLine !== v.endLine || !v.startCol || !v.endCol || v.startCol <= v.endCol),
    ),
  z.strictObject({
    kind: z.literal("sheet_range"),
    sheetName: text,
    a1Range: z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}(?::[A-Z]{1,3}[1-9]\d{0,6})?$/),
  }),
  z.strictObject({ kind: z.literal("pdf_page"), page: seq }),
  z.strictObject({
    kind: z.literal("pdf_region"),
    page: seq,
    unit: z.literal("normalized_page_0_1"),
    rotation: z.literal([0, 90, 180, 270]),
    rects: z.array(rect).min(1).max(200),
    quote: z.string().max(4000).optional(),
  }),
  z.strictObject({
    kind: z.literal("slide_node"),
    slideIndex: z.int().nonnegative(),
    shapeIndex: z.int().nonnegative().optional(),
  }),
]);
export type DocumentAnchor = z.infer<typeof documentAnchor>;
export const scopeToken = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
export const documentOpenTicket = documentAsset
  .extend({
    ticketId: documentId,
    isPinnedHistoricalRevision: z.boolean(),
    derivedPerm: documentPermission,
    canDownload: z.boolean(),
    canShare: z.boolean(),
    canDelete: z.boolean(),
    canPromote: z.boolean(),
    canConvertNative: z.boolean(),
    canAiPropose: z.boolean(),
    scopeToken,
    globalAclEpoch: seq,
    userAclEpoch: seq,
    expiresAt: z.iso.datetime(),
    contentUrl: z.string().min(1),
    mediaStreamUrl: z.url().optional(),
    thumbnailUrl: z.string().optional(),
    saveUrl: z.string().optional(),
    annotationsUrl: z.string(),
    wsRevokeChannel: z.strictObject({
      topic: z.string().startsWith("doc.acl:"),
      subscriptionToken: z.string().min(1),
    }),
    wopiEligible: z.boolean().optional(),
  })
  .refine(
    (t) =>
      (!t.saveUrl || (t.derivedPerm === "edit" && !t.isPinnedHistoricalRevision)) &&
      (!t.canAiPropose || (t.derivedPerm !== "read" && !t.isPinnedHistoricalRevision)),
  );
export type DocumentOpenTicket = z.infer<typeof documentOpenTicket>;
export const documentFence = z
  .strictObject({
    scopeKind: z.enum([
      "user_all",
      "role_subject",
      "space",
      "group",
      "project",
      "customer",
      "file_space",
      "ref_target",
    ]),
    scopeKey: z.string().min(1).max(200),
    fenceSeq: seq,
  })
  .refine(
    (v) =>
      v.scopeKey === v.scopeKey.trim() &&
      (v.scopeKind === "ref_target" || v.scopeKey.length <= 160),
  );
export const annotationInput = z.strictObject({
  revisionId: documentId,
  anchor: documentAnchor,
  bodyMd: z.string().trim().min(1).max(4000),
});
export const savePayload = z
  .strictObject({
    baseRevisionId: documentId,
    baseEtag: z.string().min(8).max(128),
    contentType: z.enum([
      "text/markdown",
      "text/plain",
      "application/json",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/csv",
      "application/octet-stream",
    ]),
    bodyUtf8: z.string().max(52428800).optional(),
    bodyBase64: z.base64().optional(),
    logicalPatchSummary: z.string().max(500).optional(),
  })
  .refine((v) => (v.bodyUtf8 === undefined) !== (v.bodyBase64 === undefined));
export type SavePayload = z.infer<typeof savePayload>;
const revision = z.strictObject({
  revisionId: documentId,
  revisionNo: seq,
  etag: z.string().min(8),
  createdAt: z.iso.datetime(),
});
export const revisionConflict = z.strictObject({
  ok: z.literal(false),
  code: z.literal("DOC_REVISION_CONFLICT"),
  message: z.string(),
  docId: documentId,
  baseRevision: revision,
  currentRevision: revision.extend({
    actorType: z.enum(["human", "bot", "system_convert"]),
    actorName: z.string(),
  }),
  threeWayDiff: z.array(
    z.strictObject({
      anchor: documentAnchor,
      baseText: z.string(),
      currentText: z.string(),
      proposedText: z.string(),
    }),
  ),
  nextActions: z.tuple([
    z.literal("reload_current"),
    z.literal("merge_and_resubmit"),
    z.literal("discard_local"),
  ]),
});
export type DocumentNamespace = z.infer<typeof documentNamespace>;
