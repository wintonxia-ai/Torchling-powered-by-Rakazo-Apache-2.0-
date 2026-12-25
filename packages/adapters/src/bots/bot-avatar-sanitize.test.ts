import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  BOT_AVATAR_UPLOAD_MAX_BYTES,
  isSafeBotAvatarWrite,
  sanitizeBotAvatarColor,
  sanitizeBotAvatarImage,
} from "./bot-avatar.js";

async function raster(format: "png" | "jpeg" | "webp") {
  const image = sharp({
    create: { width: 12, height: 10, channels: 3, background: { r: 200, g: 40, b: 40 } },
  });
  if (format === "png") return image.png().toBuffer();
  if (format === "jpeg") return image.jpeg().toBuffer();
  return image.webp().toBuffer();
}

function dataUrl(mime: string, bytes: Buffer) {
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

describe("bot avatar sanitizer", () => {
  it.each(["png", "jpeg", "webp"] as const)(
    "re-encodes a real %s upload as webp",
    async (format) => {
      const bytes = await raster(format);
      const mime = format === "jpeg" ? "image/jpeg" : `image/${format}`;
      const result = await sanitizeBotAvatarColor(dataUrl(mime, bytes));
      expect(result).toMatchObject({ color: expect.stringMatching(/^data:image\/webp;base64,/) });
      if ("color" in result) {
        const out = Buffer.from(result.color.split(",")[1] ?? "", "base64");
        const meta = await sharp(out).metadata();
        expect(meta.format).toBe("webp");
        expect(meta.width).toBe(256);
        expect(meta.height).toBe(256);
        expect(meta.exif).toBeUndefined();
      }
    },
  );

  it("strips JPEG EXIF metadata during re-encode", async () => {
    const jpeg = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: "secret-camera", ImageDescription: "gps" } } })
      .toBuffer();
    expect((await sharp(jpeg).metadata()).exif).toBeTruthy();
    const encoded = await sanitizeBotAvatarImage(jpeg);
    const out = Buffer.from(encoded.split(",")[1] ?? "", "base64");
    const meta = await sharp(out).metadata();
    expect(meta.exif).toBeUndefined();
    expect(JSON.stringify(meta)).not.toContain("secret-camera");
  });

  it("keeps hex and encoded shapes without re-encoding", async () => {
    await expect(sanitizeBotAvatarColor("#8B5CF6")).resolves.toEqual({ color: "#8B5CF6" });
    await expect(sanitizeBotAvatarColor("#8B5CF6::shape_3")).resolves.toEqual({
      color: "#8B5CF6::shape_3",
    });
  });

  it("rejects SVG disguised as image/png", async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const disguised = dataUrl("image/png", svg);
    expect(isSafeBotAvatarWrite(disguised)).toBe(false);
    await expect(sanitizeBotAvatarColor(disguised)).resolves.toMatchObject({
      error: expect.stringMatching(/SVG|损坏|仅支持/),
    });
  });

  it("rejects GIF uploads", async () => {
    const gif = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary");
    await expect(sanitizeBotAvatarColor(dataUrl("image/gif", gif))).resolves.toMatchObject({
      error: expect.stringContaining("GIF"),
    });
    await expect(sanitizeBotAvatarImage(gif)).rejects.toThrow(/GIF/);
  });

  it("rejects decoded payloads larger than 2 MiB", async () => {
    const oversized = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(BOT_AVATAR_UPLOAD_MAX_BYTES),
    ]);
    await expect(sanitizeBotAvatarImage(oversized)).rejects.toThrow(/超过 2 MB/);
    await expect(sanitizeBotAvatarColor(dataUrl("image/png", oversized))).resolves.toMatchObject({
      error: expect.stringMatching(/超过 2 MB|损坏|无效/),
    });
  });

  it("rejects oversized pixels and corrupt bytes", async () => {
    const huge = await sharp({
      create: { width: 5000, height: 5000, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();
    await expect(sanitizeBotAvatarImage(huge)).rejects.toThrow(/尺寸过大|损坏/);
    const corrupt = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from("not-a-png"),
    ]);
    await expect(sanitizeBotAvatarColor(dataUrl("image/png", corrupt))).resolves.toMatchObject({
      error: expect.stringMatching(/损坏|无效/),
    });
  });
});
