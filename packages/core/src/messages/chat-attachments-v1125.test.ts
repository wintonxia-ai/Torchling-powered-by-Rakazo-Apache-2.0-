import {
  ATTACHMENT_IMAGE_MIME_TYPES,
  isAllowedAttachmentMimeType,
  isAttachmentImageMimeType,
} from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import {
  attachmentExtensionForMimeType,
  inferAttachmentMimeType,
  messageBlockForArtifact,
  validateAttachmentMimeType,
} from "./attachments.js";

describe("V1.12.5 & V1.13.5 chat attachment whitelist", () => {
  const lightPreviewAnd3d = [
    ["svg", "image/svg+xml"],
    ["obj", "model/obj"],
    ["mtl", "model/mtl"],
    ["stl", "model/stl"],
    ["glb", "model/gltf-binary"],
    ["gltf", "model/gltf+json"],
    ["3mf", "model/3mf"],
    ["ofd", "application/ofd"],
    ["tif", "image/tiff"],
    ["tiff", "image/tiff"],
    ["heic", "image/heic"],
    ["heif", "image/heif"],
    ["xmind", "application/vnd.xmind.workbook"],
    ["drawio", "application/vnd.jgraph.mxfile"],
    ["csv", "text/csv"],
    ["zip", "application/zip"],
  ] as const;

  const readOnlyEngineering = [
    ["dxf", "image/vnd.dxf"],
    ["dwg", "image/vnd.dwg"],
    ["step", "model/step"],
    ["stp", "model/step"],
    ["iges", "model/iges"],
    ["igs", "model/iges"],
    ["ifc", "application/x-step"],
    ["vsdx", "application/vnd.ms-visio.drawing"],
    ["eml", "message/rfc822"],
    ["msg", "application/vnd.ms-outlook"],
    ["7z", "application/x-7z-compressed"],
    ["rar", "application/vnd.rar"],
    ["mpp", "application/vnd.ms-project"],
  ] as const;

  it.each([...lightPreviewAnd3d, ...readOnlyEngineering])(
    "accepts .%s (%s) across generic browser MIME reports and never classifies it as an inline raster image",
    (ext, expectedMime) => {
      expect(isAllowedAttachmentMimeType(expectedMime)).toBe(true);
      expect(() => validateAttachmentMimeType(expectedMime)).not.toThrow();
      expect(ATTACHMENT_IMAGE_MIME_TYPES).not.toContain(expectedMime);
      expect(isAttachmentImageMimeType(expectedMime)).toBe(false);
      expect(attachmentExtensionForMimeType(expectedMime)).toMatch(/^\.[a-z0-9]+$/);

      const reportedTypes =
        ext === "csv"
          ? [undefined, "", "text/csv", "application/vnd.ms-excel", "application/octet-stream"]
          : ext === "zip" || ext === "7z" || ext === "rar"
            ? [undefined, "", expectedMime, "application/octet-stream"]
            : [
                undefined,
                "",
                expectedMime,
                "application/octet-stream",
                "text/plain",
                "application/json",
                "application/zip",
                "application/x-zip-compressed",
                "text/xml",
              ];

      for (const reported of reportedTypes) {
        expect(inferAttachmentMimeType(`[QA-TEST] 样本.${ext}`, reported)).toBe(expectedMime);
        expect(inferAttachmentMimeType(`SAMPLE.${ext.toUpperCase()}`, reported)).toBe(expectedMime);
      }

      const block = messageBlockForArtifact({
        id: `art-${ext}`,
        name: `sample.${ext}`,
        mimeType: expectedMime,
        size: 128,
      });
      expect(block.kind).toBe("file");
    },
  );

  it.each([
    "payload.exe",
    "PAYLOAD.EXE",
    "script.bat",
    "install.cmd",
    "run.sh",
    "deploy.ps1",
    "index.html",
    "page.htm",
    "evil.xhtml",
    "bundle.js",
    "worker.mjs",
    "preload.cjs",
    "tool.jar",
  ])(
    "rejects dangerous executable or active script file %s even with spoofed MIME types",
    (name) => {
      for (const spoofed of [
        undefined,
        "",
        "text/plain",
        "text/html",
        "application/javascript",
        "application/octet-stream",
        "application/zip",
        "image/png",
        "model/obj",
      ]) {
        expect(inferAttachmentMimeType(name, spoofed)).toBeNull();
      }
    },
  );

  it("rejects text/html as a chat attachment MIME type", () => {
    expect(isAllowedAttachmentMimeType("text/html")).toBe(false);
    expect(() => validateAttachmentMimeType("text/html")).toThrow();
  });
});
