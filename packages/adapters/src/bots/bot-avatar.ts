import type { MessageBlock } from "@rakazo/contracts";
import { BOT_AVATAR_VALUE_MAX_LENGTH, isBotAvatarValue } from "@rakazo/contracts";

export const BOT_AVATAR_ENCODE_SIZE = 256;
export const BOT_AVATAR_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const BOT_AVATAR_UPLOAD_MAX_PIXELS = 4096 * 4096;

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const SHAPE_SUFFIX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})::shape_\d+$/;
const DATA_URL = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

export type BotAvatarSanitizeResult = { color: string } | { error: string };

function decodeBase64(payload: string): Buffer | null {
  try {
    const bytes = Buffer.from(payload, "base64");
    if (!bytes.length) return null;
    return bytes;
  } catch {
    return null;
  }
}

function sniffRaster(bytes: Buffer): "png" | "jpeg" | "webp" | "gif" | "svg" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return "jpeg";
  if (
    bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "webp";
  if (
    bytes.length >= 6 &&
    (bytes.toString("ascii", 0, 6) === "GIF87a" || bytes.toString("ascii", 0, 6) === "GIF89a")
  )
    return "gif";
  const head = bytes.subarray(0, Math.min(bytes.length, 256)).toString("utf8").trimStart();
  if (head.startsWith("<") || head.toLowerCase().includes("<svg")) return "svg";
  return null;
}

/** Sync gate used by request schemas: hex/shape, or a PNG/JPEG/WebP data URL whose magic matches. */
export function isSafeBotAvatarWrite(raw: string): boolean {
  if (!raw || raw.length > BOT_AVATAR_VALUE_MAX_LENGTH) return false;
  if (HEX_COLOR.test(raw) || SHAPE_SUFFIX.test(raw)) return true;
  const match = DATA_URL.exec(raw);
  if (!match) return false;
  const declared = match[1] === "image/jpg" ? "image/jpeg" : match[1];
  const bytes = decodeBase64(match[2] ?? "");
  if (!bytes || bytes.length > BOT_AVATAR_UPLOAD_MAX_BYTES) return false;
  const sniffed = sniffRaster(bytes);
  if (sniffed === "png") return declared === "image/png";
  if (sniffed === "jpeg") return declared === "image/jpeg";
  if (sniffed === "webp") return declared === "image/webp";
  return false;
}

export async function sanitizeBotAvatarImage(bytes: Uint8Array): Promise<string> {
  if (!bytes.length) throw new Error("图片数据无效或已损坏");
  if (bytes.length > BOT_AVATAR_UPLOAD_MAX_BYTES)
    throw new Error("头像图片超过 2 MB，请缩小后再试");
  const sniffed = sniffRaster(Buffer.from(bytes));
  if (sniffed === "svg") throw new Error("不支持 SVG 头像，请改用 PNG、JPEG 或 WebP");
  if (sniffed === "gif") throw new Error("不支持 GIF 动图头像，请改用 PNG、JPEG 或 WebP");
  if (sniffed !== "png" && sniffed !== "jpeg" && sniffed !== "webp")
    throw new Error("仅支持 PNG、JPEG 或 WebP 图片");
  const { default: sharp } = await import("sharp");
  let image: ReturnType<typeof import("sharp")["default"]>;
  try {
    image = sharp(bytes, {
      limitInputPixels: BOT_AVATAR_UPLOAD_MAX_PIXELS,
      pages: 1,
      failOn: "error",
    });
    const meta = await image.metadata();
    if ((meta.pages ?? 1) > 1) throw new Error("不支持动态图片，请改用静态 PNG、JPEG 或 WebP");
    if (!meta.width || !meta.height) throw new Error("图片数据无效或已损坏");
  } catch (error) {
    if (error instanceof Error && /不支持|损坏|超过|仅支持/.test(error.message)) throw error;
    const message = error instanceof Error ? error.message : "";
    if (/pixel|limitInputPixels|exceeds/i.test(message))
      throw new Error("图片尺寸过大，请缩小后再试");
    throw new Error("图片数据无效或已损坏");
  }
  const webp = await image
    .rotate()
    .resize(BOT_AVATAR_ENCODE_SIZE, BOT_AVATAR_ENCODE_SIZE, {
      fit: "cover",
      position: "centre",
    })
    .webp({ quality: 85 })
    .toBuffer();
  const dataUrl = `data:image/webp;base64,${webp.toString("base64")}`;
  if (dataUrl.length > BOT_AVATAR_VALUE_MAX_LENGTH) throw new Error("头像图片过大，请缩小后再试");
  return dataUrl;
}

export async function sanitizeBotAvatarColor(raw: string): Promise<BotAvatarSanitizeResult> {
  const color = raw.trim();
  if (!color) return { error: "头像无效" };
  if (HEX_COLOR.test(color) || SHAPE_SUFFIX.test(color)) {
    return isBotAvatarValue(color) ? { color } : { error: "头像无效" };
  }
  if (!color.startsWith("data:image/")) return { error: "头像无效" };
  const match = DATA_URL.exec(color);
  if (!match) {
    if (/^data:image\/svg\+xml/i.test(color) || /^data:image\/gif/i.test(color))
      return { error: "不支持 SVG 或 GIF 头像，请改用 PNG、JPEG 或 WebP" };
    return { error: "仅支持 PNG、JPEG 或 WebP 图片" };
  }
  if (!isSafeBotAvatarWrite(color)) {
    const bytes = decodeBase64(match[2] ?? "");
    if (bytes && bytes.length > BOT_AVATAR_UPLOAD_MAX_BYTES)
      return { error: "头像图片超过 2 MB，请缩小后再试" };
    const sniffed = bytes ? sniffRaster(bytes) : null;
    if (sniffed === "svg") return { error: "不支持 SVG 头像，请改用 PNG、JPEG 或 WebP" };
    if (sniffed === "gif") return { error: "不支持 GIF 动图头像，请改用 PNG、JPEG 或 WebP" };
    return { error: "图片数据无效或已损坏" };
  }
  const bytes = decodeBase64(match[2] ?? "");
  if (!bytes) return { error: "图片数据无效或已损坏" };
  try {
    return { color: await sanitizeBotAvatarImage(bytes) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "图片数据无效或已损坏" };
  }
}

export function attachedImageArtifactIds(blocks: MessageBlock[] | undefined): string[] {
  if (!blocks?.length) return [];
  return blocks
    .filter((block): block is Extract<MessageBlock, { kind: "image" }> => block.kind === "image")
    .map((block) => block.artifactId);
}

export async function encodeBotAvatarImage(bytes: Uint8Array): Promise<string> {
  // sharp is a native addon; load it only when an image is processed.
  const { default: sharp } = await import("sharp");
  const webp = await sharp(bytes)
    .rotate()
    .resize(BOT_AVATAR_ENCODE_SIZE, BOT_AVATAR_ENCODE_SIZE, {
      fit: "cover",
      position: "centre",
    })
    .webp({ quality: 90 })
    .toBuffer();
  const dataUrl = `data:image/webp;base64,${webp.toString("base64")}`;
  if (dataUrl.length > BOT_AVATAR_VALUE_MAX_LENGTH) {
    throw new Error("Avatar image is too large");
  }
  return dataUrl;
}

export async function resolveUpdateBotAvatar(input: {
  color?: unknown;
  artifactId?: unknown;
  useAttachedImage?: unknown;
  sourceImageArtifactIds: readonly string[];
  loadArtifact: (id: string) => Promise<Uint8Array | null>;
}): Promise<{ color: string } | { error: string }> {
  const artifactId =
    typeof input.artifactId === "string" && input.artifactId.trim()
      ? input.artifactId.trim()
      : undefined;
  const useAttachedImage = input.useAttachedImage === true;
  const color = typeof input.color === "string" ? input.color.trim() : undefined;

  const imageId =
    artifactId ?? (useAttachedImage ? input.sourceImageArtifactIds.at(-1) : undefined);

  if (imageId) {
    const bytes = await input.loadArtifact(imageId);
    if (!bytes) {
      return { error: "Image is not in this space or is not an attached picture." };
    }
    try {
      return { color: await encodeBotAvatarImage(bytes) };
    } catch {
      return { error: "Could not use that image as an avatar." };
    }
  }

  if (useAttachedImage) {
    return { error: "No attached image on this message." };
  }

  if (color !== undefined) {
    if (!isBotAvatarValue(color)) {
      return {
        error:
          "color must be a hex value, an encoded shape like #8B5CF6::shape_3, or a data image.",
      };
    }
    return { color };
  }

  return { error: "missing" };
}
