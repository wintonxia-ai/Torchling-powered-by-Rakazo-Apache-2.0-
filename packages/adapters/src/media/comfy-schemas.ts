import { ATTACHMENT_MAX_BYTES } from "@rakazo/contracts";
import { z } from "zod";

export const RESTRICTED_ROLE_ONLY_TAG = "restricted_role_only";

export const COMFY_WORKFLOW_IDS = {
  comfy_generate_2d: "z_image_turbo_v1",
  comfy_image_to_3d: "step1x_3d_v1",
} as const;

export const COMFY_SKILL_IDS = {
  comfy_generate_2d: "SK-701",
  comfy_image_to_3d: "SK-702",
} as const;

export type ComfyToolName = keyof typeof COMFY_WORKFLOW_IDS;
export type ComfyWorkflowId = (typeof COMFY_WORKFLOW_IDS)[ComfyToolName];
export type ComfySkillId = (typeof COMFY_SKILL_IDS)[ComfyToolName];

export const COMFY_ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3"] as const;
export const COMFY_LIGHTING_OPTIONS = [
  "studio",
  "natural",
  "warm_soft",
  "dramatic",
  "backlit",
  "default",
] as const;
export const COMFY_TONE_OPTIONS = [
  "neutral",
  "warm",
  "cool",
  "high_contrast",
  "pastel",
  "cinematic",
] as const;
export const COMFY_2D_OUTPUT_FORMATS = ["png", "webp"] as const;
export const COMFY_3D_OUTPUT_FORMATS = ["glb", "stl", "obj"] as const;
export const COMFY_TEXTURE_RESOLUTIONS = [512, 1024, 2048] as const;

export const COMFY_MAX_SEED = 2_147_483_647;

const SAFE_ARTIFACT_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;

/**
 * Strip ASCII control characters (0x00..0x1F, 0x7F) from prompt text before length checks.
 * Newlines and tabs are normalized to single spaces; all other control bytes are dropped.
 */
export function stripControlCharacters(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += " ";
    } else if (code >= 0x20 && code !== 0x7f) {
      out += raw[i]!;
    }
  }
  return out.trim();
}

export function isSafeArtifactId(value: string): boolean {
  if (!value || value.length > 128) return false;
  if (
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("..") ||
    value.includes("://") ||
    value.includes(":")
  ) {
    return false;
  }
  return SAFE_ARTIFACT_ID_RE.test(value);
}

const sanitizedPromptSchema = z
  .string()
  .transform((value) => stripControlCharacters(value))
  .pipe(z.string().min(1).max(1000));

const sanitizedNegativePromptSchema = z
  .string()
  .transform((value) => stripControlCharacters(value))
  .pipe(z.string().max(500));

const seedSchema = z.number().int().min(0).max(COMFY_MAX_SEED);

export const comfyGenerate2dInputSchema = z.strictObject({
  prompt: sanitizedPromptSchema,
  negative_prompt: sanitizedNegativePromptSchema.optional(),
  aspect_ratio: z.enum(COMFY_ASPECT_RATIOS),
  lighting: z.enum(COMFY_LIGHTING_OPTIONS).optional(),
  tone: z.enum(COMFY_TONE_OPTIONS).optional(),
  steps: z.number().int().min(4).max(12).optional(),
  cfg: z.number().min(1.0).max(4.0).optional(),
  seed: seedSchema.optional(),
  output_format: z.enum(COMFY_2D_OUTPUT_FORMATS).optional(),
});

export type ComfyGenerate2dInput = z.infer<typeof comfyGenerate2dInputSchema>;

export const comfySourceArtifactIdSchema = z.string().refine((value) => isSafeArtifactId(value), {
  message: "source_artifact_id must be a valid artifact ID without path segments, '..' or URLs.",
});

export const comfyImageTo3dInputSchema = z.strictObject({
  source_artifact_id: comfySourceArtifactIdSchema,
  output_format: z.enum(COMFY_3D_OUTPUT_FORMATS),
  target_faces: z.number().int().min(10_000).max(100_000).optional(),
  texture_resolution: z.union([z.literal(512), z.literal(1024), z.literal(2048)]).optional(),
  seed: seedSchema.optional(),
});

export type ComfyImageTo3dInput = z.infer<typeof comfyImageTo3dInputSchema>;

const PRESET_KEYS_2D: ReadonlySet<string> = new Set([
  "negative_prompt",
  "aspect_ratio",
  "lighting",
  "tone",
  "steps",
  "cfg",
  "seed",
  "output_format",
]);

// source_artifact_id must NEVER be inherited from bot preset overrides.
const PRESET_KEYS_3D: ReadonlySet<string> = new Set([
  "output_format",
  "target_faces",
  "texture_resolution",
  "seed",
]);

/**
 * Merge whitelisted scalar presets from `bot_skill_bindings.param_overrides` with user arguments
 * (user arguments always win) and re-validate strictly via Zod `.strict()`.
 */
export function mergeAndValidateComfyArgs(
  tool: "comfy_generate_2d",
  presetOverrides: Record<string, unknown> | undefined,
  userArgs: Record<string, unknown>,
): z.ZodSafeParseResult<ComfyGenerate2dInput>;
export function mergeAndValidateComfyArgs(
  tool: "comfy_image_to_3d",
  presetOverrides: Record<string, unknown> | undefined,
  userArgs: Record<string, unknown>,
): z.ZodSafeParseResult<ComfyImageTo3dInput>;
export function mergeAndValidateComfyArgs(
  tool: ComfyToolName,
  presetOverrides: Record<string, unknown> | undefined,
  userArgs: Record<string, unknown>,
): z.ZodSafeParseResult<ComfyGenerate2dInput> | z.ZodSafeParseResult<ComfyImageTo3dInput> {
  const allowedPresetKeys = tool === "comfy_generate_2d" ? PRESET_KEYS_2D : PRESET_KEYS_3D;
  const merged: Record<string, unknown> = {};
  if (presetOverrides) {
    for (const [key, value] of Object.entries(presetOverrides)) {
      if (allowedPresetKeys.has(key) && value !== undefined) {
        merged[key] = value;
      }
    }
  }
  for (const [key, value] of Object.entries(userArgs)) {
    if (value !== undefined) {
      merged[key] = value;
    }
  }
  return tool === "comfy_generate_2d"
    ? comfyGenerate2dInputSchema.safeParse(merged)
    : comfyImageTo3dInputSchema.safeParse(merged);
}

export type ComfyOutputFormat =
  | (typeof COMFY_2D_OUTPUT_FORMATS)[number]
  | (typeof COMFY_3D_OUTPUT_FORMATS)[number];

export const COMFY_OUTPUT_MIME_BY_FORMAT: Record<ComfyOutputFormat, string> = {
  png: "image/png",
  webp: "image/webp",
  glb: "model/gltf-binary",
  stl: "model/stl",
  obj: "model/obj",
};

const ALLOWED_RESPONSE_MIMES: Record<ComfyOutputFormat, ReadonlySet<string>> = {
  png: new Set(["image/png"]),
  webp: new Set(["image/webp"]),
  glb: new Set(["model/gltf-binary", "application/octet-stream"]),
  stl: new Set([
    "model/stl",
    "application/vnd.ms-pki.stl",
    "application/sla",
    "application/octet-stream",
    "text/plain",
  ]),
  obj: new Set(["model/obj", "text/plain", "application/octet-stream"]),
};

/** Inspect file magic bytes for PNG / JPEG / WEBP images. */
export function detectImageMagic(
  bytes: Uint8Array,
): "image/png" | "image/jpeg" | "image/webp" | null {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function validateSourceImageBytes(
  bytes: Uint8Array,
  maxBytes = ATTACHMENT_MAX_BYTES,
):
  | { ok: true; mimeType: "image/png" | "image/jpeg" | "image/webp" }
  | { ok: false; error: string } {
  if (!bytes.byteLength) return { ok: false, error: "源图片产物为空。" };
  if (bytes.byteLength > maxBytes) {
    return { ok: false, error: `源图片体积超出上限（${maxBytes} 字节）。` };
  }
  const mimeType = detectImageMagic(bytes);
  if (!mimeType) {
    return { ok: false, error: "源图片格式无效，仅支持 PNG、JPEG 或 WEBP。" };
  }
  return { ok: true, mimeType };
}

function hasDisallowedBinaryHeader(bytes: Uint8Array): boolean {
  // Reject MZ (PE), ELF, Mach-O, HTML/SVG/XML, shell shebang
  if (bytes.byteLength >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return true;
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) return true;
  const head = Buffer.from(bytes.subarray(0, Math.min(256, bytes.byteLength)))
    .toString("utf8")
    .trimStart()
    .toLowerCase();
  if (
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<svg") ||
    head.startsWith("<script") ||
    head.startsWith("<?xml")
  ) {
    return true;
  }
  return false;
}

function isValidGlbBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 12) return false;
  // Magic "glTF" (0x46546C67 LE -> 0x67, 0x6C, 0x54, 0x46)
  if (bytes[0] !== 0x67 || bytes[1] !== 0x6c || bytes[2] !== 0x54 || bytes[3] !== 0x46) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  return version >= 1 && version <= 2 && declaredLength >= 12 && declaredLength <= bytes.byteLength;
}

function isValidStlBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 15 || hasDisallowedBinaryHeader(bytes)) return false;
  // Binary STL: 80-byte header + uint32 triangle count + 50 bytes per triangle
  if (bytes.byteLength >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const triangles = view.getUint32(80, true);
    if (84 + triangles * 50 === bytes.byteLength) return true;
  }
  // ASCII STL: starts with "solid" and contains "facet" or "endsolid"
  const text = Buffer.from(bytes).toString("utf8");
  const trimmed = text.trimStart();
  return /^solid\b/i.test(trimmed) && /\b(?:facet|endsolid)\b/i.test(trimmed);
}

function isValidObjBytes(bytes: Uint8Array): boolean {
  if (!bytes.byteLength || hasDisallowedBinaryHeader(bytes)) return false;
  // Reject NUL bytes in text OBJ
  for (let i = 0; i < Math.min(bytes.byteLength, 4096); i++) {
    if (bytes[i] === 0) return false;
  }
  const text = Buffer.from(bytes).toString("utf8");
  return /(?:^|\r?\n)\s*(?:v|vn|vt|f|o|g|mtllib|usemtl|#)\s+/m.test(text);
}

/** Validate downloaded artifact bytes against expected format, magic bytes, MIME, and size cap. */
export function validateComfyArtifactBytes(
  bytes: Uint8Array,
  expectedFormat: ComfyOutputFormat,
  declaredMimeType?: string | null,
  maxBytes = ATTACHMENT_MAX_BYTES,
): { ok: true; mimeType: string } | { ok: false; error: string } {
  if (!bytes.byteLength) return { ok: false, error: "执行器返回的产物为空。" };
  if (bytes.byteLength > maxBytes) {
    return { ok: false, error: `执行器返回的产物体积超出上限（${maxBytes} 字节）。` };
  }
  const normalizedDeclared = declaredMimeType?.split(";")[0]?.trim().toLowerCase();
  if (normalizedDeclared && !ALLOWED_RESPONSE_MIMES[expectedFormat].has(normalizedDeclared)) {
    return {
      ok: false,
      error: `执行器返回的 MIME 类型 ${normalizedDeclared} 与目标格式 ${expectedFormat} 不匹配。`,
    };
  }
  if (expectedFormat === "png") {
    if (detectImageMagic(bytes) !== "image/png") {
      return { ok: false, error: "产物文件头不是有效的 PNG 图像。" };
    }
    return { ok: true, mimeType: "image/png" };
  }
  if (expectedFormat === "webp") {
    if (detectImageMagic(bytes) !== "image/webp") {
      return { ok: false, error: "产物文件头不是有效的 WEBP 图像。" };
    }
    return { ok: true, mimeType: "image/webp" };
  }
  if (expectedFormat === "glb") {
    if (!isValidGlbBytes(bytes)) {
      return { ok: false, error: "产物文件头不是有效的 GLB 模型。" };
    }
    return { ok: true, mimeType: "model/gltf-binary" };
  }
  if (expectedFormat === "stl") {
    if (!isValidStlBytes(bytes)) {
      return { ok: false, error: "产物内容不是有效的 STL 模型。" };
    }
    return { ok: true, mimeType: "model/stl" };
  }
  if (!isValidObjBytes(bytes)) {
    return { ok: false, error: "产物内容不是有效的 OBJ 模型。" };
  }
  return { ok: true, mimeType: "model/obj" };
}
