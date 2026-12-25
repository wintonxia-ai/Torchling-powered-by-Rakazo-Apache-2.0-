import { describe, expect, it } from "vitest";
import {
  comfyGenerate2dInputSchema,
  comfyImageTo3dInputSchema,
  detectImageMagic,
  isSafeArtifactId,
  mergeAndValidateComfyArgs,
  stripControlCharacters,
  validateComfyArtifactBytes,
  validateSourceImageBytes,
} from "./comfy-schemas.js";

function validPngBytes(): Uint8Array {
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
}

function validJpegBytes(): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
}

function validWebpBytes(): Uint8Array {
  return new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
  ]);
}

function validGlbBytes(): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes[0] = 0x67; // g
  bytes[1] = 0x6c; // l
  bytes[2] = 0x54; // T
  bytes[3] = 0x46; // F
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, 24, true); // total length
  return bytes;
}

describe("comfy-schemas", () => {
  it("accepts valid comfy_generate_2d parameters and strips control characters", () => {
    const parsed = comfyGenerate2dInputSchema.parse({
      prompt: "\u0000\u0007现代简约台灯\n暖色调\u001f",
      negative_prompt: "模糊\u0000水印\u007f",
      aspect_ratio: "16:9",
      lighting: "warm_soft",
      tone: "cinematic",
      steps: 8,
      cfg: 2.5,
      seed: 42,
      output_format: "png",
    });
    expect(parsed.prompt).toBe("现代简约台灯 暖色调");
    expect(parsed.negative_prompt).toBe("模糊水印");
    expect(parsed.aspect_ratio).toBe("16:9");
    expect(parsed.steps).toBe(8);
    expect(stripControlCharacters("\u0001abc\tdef\u0000")).toBe("abc def");
  });

  it("rejects out-of-range and unknown keys for comfy_generate_2d", () => {
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "",
        aspect_ratio: "1:1",
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "a".repeat(1001),
        aspect_ratio: "1:1",
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        negative_prompt: "x".repeat(501),
        aspect_ratio: "1:1",
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "21:9",
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        steps: 3,
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        steps: 13,
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        cfg: 0.9,
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        cfg: 4.1,
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        seed: 2_147_483_648,
      }).success,
    ).toBe(false);
    // Unknown keys strictly rejected (anti-injection)
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        ckpt_name: "evil.safetensors",
      }).success,
    ).toBe(false);
    expect(
      comfyGenerate2dInputSchema.safeParse({
        prompt: "lamp",
        aspect_ratio: "1:1",
        workflow_json: "{}",
      }).success,
    ).toBe(false);
  });

  it("accepts valid comfy_image_to_3d parameters and rejects path traversal, URLs, and unknown keys", () => {
    const ok = comfyImageTo3dInputSchema.parse({
      source_artifact_id: "art_2026_abc-123",
      output_format: "glb",
      target_faces: 40_000,
      texture_resolution: 1024,
      seed: 12345,
    });
    expect(ok.source_artifact_id).toBe("art_2026_abc-123");
    expect(ok.output_format).toBe("glb");

    const badArtifactIds = [
      "../secret.png",
      "..\\secret.png",
      "foo/bar",
      "foo\\bar",
      "..",
      "https://example.com/a.png",
      "http://169.254.169.254/latest/meta-data",
      "file:///etc/passwd",
      "art id with spaces",
      "",
    ];
    for (const bad of badArtifactIds) {
      expect(isSafeArtifactId(bad)).toBe(false);
      expect(
        comfyImageTo3dInputSchema.safeParse({
          source_artifact_id: bad,
          output_format: "glb",
        }).success,
      ).toBe(false);
    }

    expect(
      comfyImageTo3dInputSchema.safeParse({
        source_artifact_id: "art_1",
        output_format: "glb",
        target_faces: 9_999,
      }).success,
    ).toBe(false);
    expect(
      comfyImageTo3dInputSchema.safeParse({
        source_artifact_id: "art_1",
        output_format: "glb",
        target_faces: 100_001,
      }).success,
    ).toBe(false);
    expect(
      comfyImageTo3dInputSchema.safeParse({
        source_artifact_id: "art_1",
        output_format: "glb",
        texture_resolution: 4096,
      }).success,
    ).toBe(false);
    expect(
      comfyImageTo3dInputSchema.safeParse({
        source_artifact_id: "art_1",
        output_format: "fbx",
      }).success,
    ).toBe(false);
    expect(
      comfyImageTo3dInputSchema.safeParse({
        source_artifact_id: "art_1",
        output_format: "glb",
        custom_node: "evil",
      }).success,
    ).toBe(false);
  });

  it("merges whitelisted bot preset defaults with user overrides and blocks preset source_artifact_id injection", () => {
    const merged2d = mergeAndValidateComfyArgs(
      "comfy_generate_2d",
      {
        aspect_ratio: "16:9",
        lighting: "warm_soft",
        steps: 8,
        ignored_preset_key: "ignored",
      },
      {
        prompt: "极简陶瓷花瓶",
        lighting: "studio",
      },
    );
    expect(merged2d.success).toBe(true);
    if (merged2d.success) {
      expect(merged2d.data).toEqual({
        prompt: "极简陶瓷花瓶",
        aspect_ratio: "16:9",
        lighting: "studio",
        steps: 8,
      });
    }

    // User unknown key still fails strict validation
    const unknownUserKey = mergeAndValidateComfyArgs(
      "comfy_generate_2d",
      { aspect_ratio: "1:1" },
      { prompt: "test", lora: "hack.safetensors" },
    );
    expect(unknownUserKey.success).toBe(false);

    // Preset cannot inject source_artifact_id into comfy_image_to_3d
    const presetSourceBlocked = mergeAndValidateComfyArgs(
      "comfy_image_to_3d",
      { source_artifact_id: "stolen_art", output_format: "glb", target_faces: 30_000 },
      {},
    );
    expect(presetSourceBlocked.success).toBe(false);
  });

  it("validates source image magic bytes and downloaded 2D/3D artifact formats", () => {
    expect(detectImageMagic(validPngBytes())).toBe("image/png");
    expect(detectImageMagic(validJpegBytes())).toBe("image/jpeg");
    expect(detectImageMagic(validWebpBytes())).toBe("image/webp");
    expect(detectImageMagic(new Uint8Array([0x00, 0x01, 0x02]))).toBeNull();

    expect(validateSourceImageBytes(validPngBytes()).ok).toBe(true);
    expect(validateSourceImageBytes(validPngBytes(), 4).ok).toBe(false);
    expect(validateSourceImageBytes(Buffer.from("<svg></svg>")).ok).toBe(false);

    expect(validateComfyArtifactBytes(validPngBytes(), "png", "image/png").ok).toBe(true);
    expect(validateComfyArtifactBytes(validPngBytes(), "png", "text/html").ok).toBe(false);
    expect(validateComfyArtifactBytes(validWebpBytes(), "webp", "image/webp").ok).toBe(true);
    expect(validateComfyArtifactBytes(validGlbBytes(), "glb", "model/gltf-binary").ok).toBe(true);
    expect(validateComfyArtifactBytes(Buffer.from("<html>bad</html>"), "glb").ok).toBe(false);
    expect(
      validateComfyArtifactBytes(
        Buffer.from("solid box\nfacet normal 0 0 1\nendsolid box\n"),
        "stl",
      ).ok,
    ).toBe(true);
    expect(validateComfyArtifactBytes(Buffer.from("v 0 0 0\nv 1 0 0\nf 1 2 3\n"), "obj").ok).toBe(
      true,
    );
    expect(
      validateComfyArtifactBytes(Buffer.from("<html><script>alert(1)</script></html>"), "obj").ok,
    ).toBe(false);
  });
});
