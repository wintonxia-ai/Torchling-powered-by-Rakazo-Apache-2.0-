import { crc32 } from "node:zlib";
import { inspectContent } from "@rakazo/adapters/doc-engine";
import type { Download } from "@rakazo/adapters/visual-studio";
import { sha256, VisualUpstreamError } from "@rakazo/adapters/visual-studio";
import type { VisualPermissions, VisualReferenceItem } from "@rakazo/contracts/visual-studio";
import {
  VisualCardSchema,
  VisualIdSchema,
  VisualReferenceIdSchema,
  VisualReferenceItemSchema,
  VisualRoundSummarySchema,
  VisualSessionSchema,
  visualPreviewPath,
  visualReferencePreviewPath,
} from "@rakazo/contracts/visual-studio";
import type { StoredVisualSession } from "@rakazo/db/visual-studio";
import { z } from "zod";

export { type Download, sha256, tier, VisualUpstreamError } from "@rakazo/adapters/visual-studio";

const unsafe =
  /(?:https?:|\/\/|\\|:\s*8446|%[a-f\d]{2}|\braw(?:_url)?\b|<|javascript:|vbscript:|\bon[a-z]+\s*=|\p{Cc})/iu;
export function safeLabel(value: unknown, fallback = "视觉方案") {
  return typeof value === "string" && value.trim() && !unsafe.test(value)
    ? value.trim().slice(0, 160)
    : fallback;
}

// Rebuild each nested object explicitly. Never merge upstream objects into the response.
const reference = z.object({
  ref_id: VisualReferenceIdSchema,
  title: z.string(),
  elements: z
    .array(z.object({ id: z.string(), label: z.string() }))
    .max(128)
    .default([]),
});
export function sanitizeReferences(sid: string, input: unknown) {
  const data = z
    .object({ session_id: VisualIdSchema.optional(), references: z.array(reference).max(100) })
    .parse(input);
  if (data.session_id && data.session_id !== sid) throw new VisualUpstreamError();
  return data.references.map(({ ref_id, title, elements }) =>
    VisualReferenceItemSchema.parse({
      refId: ref_id,
      title: safeLabel(title, "参考图"),
      previewUrl: visualReferencePreviewPath(sid, ref_id),
      elements: elements.map(({ id, label }) => ({ id, label: safeLabel(label, "元素") })),
    }),
  );
}

export function sanitizeRound(sid: string, base: number, displayName: string, input: unknown) {
  const data = z
    .object({
      session_id: VisualIdSchema.optional(),
      round_no: z.int32(),
      draft_id: VisualIdSchema,
      element_tags: z.array(z.string()).max(128).default([]),
      details: z
        .object({ engine_label: z.string(), privacy_label: z.string(), change_summary: z.string() })
        .optional(),
    })
    .parse(input);
  if (data.round_no !== base + 1 || (data.session_id && data.session_id !== sid))
    throw new VisualUpstreamError();
  const { details } = data;
  return {
    summary: VisualRoundSummarySchema.parse({
      roundNo: data.round_no,
      draftId: data.draft_id,
      previewUrl: visualPreviewPath(sid, data.draft_id),
      updatedAt: new Date().toISOString(),
      updatedBy: safeLabel(displayName, "成员"),
      ...(details
        ? {
            details: {
              engineLabel: safeLabel(details.engine_label, "视觉创作"),
              privacyLabel: safeLabel(details.privacy_label, "水印预览"),
              changeSummary: safeLabel(details.change_summary, "已更新"),
            },
          }
        : {}),
    }),
    elementTags: data.element_tags
      .map((t) => safeLabel(t, ""))
      .filter(Boolean)
      .slice(0, 3),
  };
}

export function visualCard(s: StoredVisualSession) {
  const { sessionId, status, currentRoundNo, stateVersion, latestDraftMeta } = s;
  const final = s.finalEntryId
    ? { finalEntryId: s.finalEntryId, recipeEntryId: s.recipeEntryId }
    : { finalDocAssetId: s.finalDocAssetId, recipeDocAssetId: s.recipeDocAssetId };
  return VisualCardSchema.parse({
    sessionId,
    title: "视觉方案",
    status,
    currentRoundNo,
    stateVersion,
    ...(status === "approved"
      ? { approvedRoundNo: s.approvedRoundNo, ...final }
      : latestDraftMeta
        ? {
            previewUrl: latestDraftMeta.versions.at(-1)?.previewUrl,
            elementTags: latestDraftMeta.elementTags,
          }
        : {}),
  });
}
export function visualSession(
  s: StoredVisualSession,
  permissions: VisualPermissions,
  references: VisualReferenceItem[] = [],
) {
  const closed = s.status === "approved";
  return VisualSessionSchema.parse({
    ...visualCard(s),
    scope:
      s.scopeType === "bot_thread"
        ? { scopeType: s.scopeType, threadId: s.threadId, botId: s.boundBotId }
        : { scopeType: s.scopeType, groupId: s.groupId },
    cardMessageId: s.cardMessageId,
    permissions: {
      ...permissions,
      canIterate: permissions.canIterate && !closed && !s.approveIdempotencyKey,
      canApprove: permissions.canApprove && !closed,
    },
    versions: s.latestDraftMeta?.versions ?? [],
    references: closed ? [] : references,
    busy: s.busy,
    ...(s.busy ? { busyBy: safeLabel(s.busyBy, "成员") } : {}),
  });
}

function checkPng(b: Buffer) {
  if (
    b.length < 57 ||
    b.toString("hex", 0, 8) !== "89504e470d0a1a0a" ||
    b.toString("latin1", 12, 16) !== "IHDR" ||
    b.readUInt32BE(8) !== 13
  )
    throw new VisualUpstreamError("UPSTREAM_PNG_INVALID");
  let pixels = false;
  for (let offset = 8; offset <= b.length - 12; ) {
    const size = b.readUInt32BE(offset),
      type = b.toString("latin1", offset + 4, offset + 8),
      end = offset + 8 + size;
    if (end + 4 > b.length || crc32(b.subarray(offset + 4, end)) !== b.readUInt32BE(end))
      throw new VisualUpstreamError("UPSTREAM_PNG_INVALID");
    if (type === "IDAT" && size) pixels = true;
    if (type === "IEND") {
      if (!pixels || size || offset + 4 !== b.length - 8) break;
      return [b.readUInt32BE(16), b.readUInt32BE(20)] as const;
    }
    offset = end + 4;
  }
  throw new VisualUpstreamError("UPSTREAM_PNG_IEND_INVALID");
}

function previewSize(b: Buffer, mime: string) {
  if (mime === "image/png") return checkPng(b);
  if (mime === "image/jpeg") {
    inspectContent("preview.jpg", b);
    for (let offset = 2; offset + 9 < b.length && b[offset] === 255; ) {
      const marker = b[offset + 1]!;
      if (marker === 218) break;
      if (marker >= 192 && marker <= 195)
        return [b.readUInt16BE(offset + 7), b.readUInt16BE(offset + 5)] as const;
      offset += 2 + b.readUInt16BE(offset + 2);
    }
  }
  if (mime === "image/webp" && b.length >= 30) {
    inspectContent("preview.webp", b);
    const type = b.toString("latin1", 12, 16);
    if (type === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)] as const;
    if (type === "VP8L" && b[20] === 47)
      return [1 + (b.readUInt16LE(21) & 16383), 1 + ((b.readUInt32LE(21) >>> 14) & 16383)] as const;
    if (type === "VP8 " && b.readUIntBE(23, 3) === 0x9d012a)
      return [b.readUInt16LE(26) & 16383, b.readUInt16LE(28) & 16383] as const;
  }
  throw new VisualUpstreamError("INVALID_PREVIEW");
}

export function validatePreview(
  { bytes, mime }: { bytes: Buffer; mime: string },
  kind: "preview" | "clean" | "legend" | "reference" = "preview",
) {
  if (bytes.length > 8 * 1024 * 1024) throw new VisualUpstreamError("INVALID_PREVIEW");
  const [w, h] = previewSize(bytes, mime);
  if (!w || !h || (kind === "reference" ? Math.max(w, h) > 1920 : w > 1280 || h > 720))
    throw new VisualUpstreamError("INVALID_PREVIEW");
  return bytes;
}

function verify(file: Download, expected: string) {
  if (file.digest !== expected || sha256(file.bytes) !== expected)
    throw new VisualUpstreamError("UPSTREAM_HASH_MISMATCH");
  return file.bytes;
}
export function validateFinal(file: Download, expected: string) {
  const b = verify(file, expected);
  const [w, h] = checkPng(b);
  if (w !== 1920 || h !== 1080) throw new VisualUpstreamError("UPSTREAM_PNG_SIZE_INVALID");
  inspectContent("final.png", b);
  return b;
}

// Check the signed bytes first, then strip metadata and escape markup even inside JSON strings.
export function sanitizeRecipe(file: Download, expected: string, target: number) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(verify(file, expected));
  const recipe = z
    .object({
      round_no: z.int32().positive().optional(),
      width: z.literal(1920).optional(),
      height: z.literal(1080).optional(),
      seed: z.int().nonnegative().optional(),
      steps: z.int().positive().optional(),
      denoise: z.number().min(0).max(1).optional(),
      style: z.string().optional(),
      model: z.string().optional(),
      prompt: z.string().max(8000).optional(),
      negative_prompt: z.string().max(8000).optional(),
    })
    .parse(JSON.parse(text));
  if (recipe.round_no !== undefined && recipe.round_no !== target) throw new VisualUpstreamError();
  const sanitized = JSON.stringify({ ...recipe, round_no: target }, (_key, value: unknown) =>
    typeof value === "string" &&
    (unsafe.test(value) ||
      /token|password|secret|bearer\s|api[_-]?key|[\w.+-]+@[\w.-]+/i.test(value))
      ? undefined
      : value,
  );
  const bytes = Buffer.from(sanitized);
  inspectContent("recipe.json", bytes);
  return bytes;
}
