import { createHash } from "node:crypto";
export const tier = "draft-720p-watermarked";
export const sha256 = (data: Uint8Array | string) =>
  createHash("sha256").update(data).digest("hex");

export class VisualUpstreamError extends Error {
  constructor(readonly code = "INVALID_UPSTREAM_RESPONSE") {
    super(code);
  }
}

export type Download = { bytes: Buffer; digest: string };
