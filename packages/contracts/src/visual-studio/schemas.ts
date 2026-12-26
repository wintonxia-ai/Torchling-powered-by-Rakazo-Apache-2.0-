import { z } from "zod";
import { Id, IsoDate } from "../ids.js";

export const SAFE_VISUAL_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const VisualIdSchema = z.string().regex(SAFE_VISUAL_ID_RE);
export const SAFE_VISUAL_REFERENCE_ID_RE = /^[A-Za-z0-9_-]{2,64}$/;
export const VisualReferenceIdSchema = z.string().regex(SAFE_VISUAL_REFERENCE_ID_RE);
const round = z.int32().positive();
const baseRound = z.int32().nonnegative();
const localId = Id.refine((value) => !/(?:\/\/|\\|:\s*8446|\/raw\b|%[0-9a-f]{2})/i.test(value));
const label = z.string().trim().max(160).pipe(localId);
const preview = z
  .string()
  .regex(
    /^\/api\/v1\/torchling\/visual-studio\/sessions\/[a-zA-Z0-9_-]{8,64}\/drafts\/[a-zA-Z0-9_-]{8,64}\/preview$/,
  );

export function visualPreviewPath(sessionId: string, draftId: string) {
  return `/api/v1/torchling/visual-studio/sessions/${VisualIdSchema.parse(sessionId)}/drafts/${VisualIdSchema.parse(draftId)}/preview`;
}

const referencePreview = z
  .string()
  .regex(
    /^\/api\/v1\/torchling\/visual-studio\/sessions\/[a-zA-Z0-9_-]{8,64}\/references\/[A-Za-z0-9_-]{2,64}\/preview$/,
  );

export function visualReferencePreviewPath(sessionId: string, refId: string) {
  return `/api/v1/torchling/visual-studio/sessions/${VisualIdSchema.parse(sessionId)}/references/${VisualReferenceIdSchema.parse(refId)}/preview`;
}

export const VisualStatusSchema = z.enum([
  "idle",
  "draft",
  "generating",
  "approving",
  "approved",
  "failed_compensation",
  "voided",
]);
export type VisualStatus = z.infer<typeof VisualStatusSchema>;

export const VisualPermissionsSchema = z.strictObject({
  canCreate: z.boolean(),
  canView: z.boolean(),
  canIterate: z.boolean(),
  canApprove: z.boolean(),
});
export type VisualPermissions = z.infer<typeof VisualPermissionsSchema>;

const coordinate = z.number().min(0).max(1);
const point = z.strictObject({ x: coordinate, y: coordinate });
export const VisualSketchGroupSchema = z.strictObject({
  id: localId,
  colorSlot: z.literal([1, 2, 3, 4, 5]),
  strokes: z.array(z.array(point).min(1).max(4096)).min(1).max(64),
  note: z.string().max(500).optional(),
});
export type VisualSketchGroup = z.infer<typeof VisualSketchGroupSchema>;

const elementId = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const VisualReferenceItemSchema = z
  .strictObject({
    refId: VisualReferenceIdSchema,
    title: label,
    previewUrl: referencePreview.optional(),
    elements: z.array(z.strictObject({ id: elementId, label })).max(128),
  })
  .refine(
    ({ refId, previewUrl }) => !previewUrl || previewUrl.endsWith(`/references/${refId}/preview`),
  );
export type VisualReferenceItem = z.infer<typeof VisualReferenceItemSchema>;

export const VisualRoundSummarySchema = z
  .strictObject({
    roundNo: round,
    draftId: VisualIdSchema,
    previewUrl: preview,
    updatedBy: label,
    updatedAt: IsoDate,
    details: z
      .strictObject({ engineLabel: label, privacyLabel: label, changeSummary: label })
      .optional(),
  })
  .refine((value) => value.previewUrl.endsWith(`/drafts/${value.draftId}/preview`));
export type VisualRoundSummary = z.infer<typeof VisualRoundSummarySchema>;

const tags = z.array(label).max(3);
export const VisualDraftMetaSchema = z
  .strictObject({
    versions: z.array(VisualRoundSummarySchema).min(1),
    elementTags: tags,
  })
  .refine(({ versions }) => versions.every((v, i) => v.roundNo === i + 1));
export type VisualDraftMeta = z.infer<typeof VisualDraftMetaSchema>;

const scope = z.discriminatedUnion("scopeType", [
  z.strictObject({ scopeType: z.literal("bot_thread"), threadId: localId, botId: localId }),
  z.strictObject({ scopeType: z.literal("managed_group"), groupId: localId }),
]);
const initialBrief = {
  title: label.optional(),
  initialPrompt: z.string().trim().min(1).max(4000).optional(),
};
export const VisualCreateSessionRequestSchema = z.discriminatedUnion("scopeType", [
  scope.options[0].extend(initialBrief),
  scope.options[1].extend(initialBrief),
]);
export type VisualCreateSessionRequest = z.infer<typeof VisualCreateSessionRequestSchema>;

const choice = z.strictObject({ refId: VisualReferenceIdSchema, elementId });
export const VisualIterateRequestSchema = z
  .strictObject({
    baseRoundNo: baseRound,
    underlayTarget: z
      .string()
      .regex(/^draft:[1-9][0-9]{0,9}$/)
      .optional(),
    referenceId: VisualReferenceIdSchema.optional(),
    prompt: z.string().max(8000).optional(),
    sketchGroups: z.array(VisualSketchGroupSchema).max(5).optional(),
    wantElements: z.array(choice).max(128).optional(),
    avoidElements: z.array(choice).max(128).optional(),
    allowMergeSlots: z.array(elementId).max(32).optional(),
  })
  .refine(
    ({ underlayTarget, baseRoundNo }) =>
      !underlayTarget || Number(underlayTarget.slice(6)) <= baseRoundNo,
  )
  .refine(({ wantElements = [], avoidElements = [] }) => {
    const all = [...wantElements, ...avoidElements];
    return new Set(all.map(({ refId, elementId }) => `${refId}:${elementId}`)).size === all.length;
  });
export type VisualIterateRequest = z.infer<typeof VisualIterateRequestSchema>;

export const VisualApproveRequestSchema = z
  .object({
    baseRoundNo: round,
    targetRoundNo: round,
    ignoredUnsent: z.boolean().optional(),
  })
  .strict()
  .refine(({ targetRoundNo, baseRoundNo }) => targetRoundNo <= baseRoundNo);
export type VisualApproveRequest = z.infer<typeof VisualApproveRequestSchema>;

export const VisualCardSchema = z
  .strictObject({
    sessionId: VisualIdSchema,
    title: label,
    status: VisualStatusSchema,
    currentRoundNo: baseRound,
    stateVersion: z.int().positive(),
    elementTags: tags.optional(),
    previewUrl: preview.optional(),
    approvedRoundNo: round.optional(),
    finalEntryId: z.uuid().optional(),
    recipeEntryId: z.uuid().optional(),
    finalDocAssetId: z.uuid().optional(),
    recipeDocAssetId: z.uuid().optional(),
  })
  .refine((card) => {
    const { approvedRoundNo, finalEntryId, recipeEntryId, finalDocAssetId, recipeDocAssetId } =
      card;
    if (card.status === "approved") {
      return (
        !card.previewUrl &&
        !!approvedRoundNo &&
        approvedRoundNo <= card.currentRoundNo &&
        ((!!finalEntryId && !!recipeEntryId && !finalDocAssetId && !recipeDocAssetId) ||
          (!!finalDocAssetId && !!recipeDocAssetId && !finalEntryId && !recipeEntryId))
      );
    }
    return (
      !approvedRoundNo &&
      !finalEntryId &&
      !recipeEntryId &&
      !finalDocAssetId &&
      !recipeDocAssetId &&
      (!card.previewUrl ||
        (card.currentRoundNo > 0 && card.previewUrl.includes(`/sessions/${card.sessionId}/`)))
    );
  });
export type VisualCard = z.infer<typeof VisualCardSchema>;

export const VisualSessionSchema = VisualCardSchema.safeExtend({
  scope,
  cardMessageId: localId,
  permissions: VisualPermissionsSchema,
  versions: z.array(VisualRoundSummarySchema),
  references: z.array(VisualReferenceItemSchema),
  busy: z.boolean(),
  busyBy: label.optional(),
  readOnlyReason: label.optional(),
}).refine(({ sessionId, status, currentRoundNo, versions, references, previewUrl }) => {
  if (status === "approved") return versions.length === 0 && references.length === 0;
  return (
    versions.length === currentRoundNo &&
    versions.every(
      (v, i) => v.roundNo === i + 1 && v.previewUrl.includes(`/sessions/${sessionId}/`),
    ) &&
    (!previewUrl || previewUrl === versions.at(-1)?.previewUrl) &&
    references.every((r) => !r.previewUrl || r.previewUrl.includes(`/sessions/${sessionId}/`))
  );
});
export type VisualSession = z.infer<typeof VisualSessionSchema>;
