import type { ByteSource, PreviewMeta, SandboxAdapter } from "@rakazo/contracts";
import { DocumentError, requireActive, stream } from "../doc-host/api";
import type { Ticket } from "../doc-host/types";
import { canEdit } from "../doc-host/types";

export const segmentLimit = 1024 * 1024;
type Mode = "view" | "read" | "comment" | "edit";

export function cadAdapter(ext: string): SandboxAdapter["id"] | undefined {
  if (/^dxf$/i.test(ext)) return "cad2d";
  if (/^dwg$/i.test(ext)) return "cadcloud";
  if (/^(step|stp|iges|igs)$/i.test(ext)) return "cad3d";
  if (/^ifc$/i.test(ext)) return "bim";
  if (/^(vsdx|eml|msg|7z|rar|mpp)$/i.test(ext)) return "extra";
}
export class PreviewAdapterRegistry {
  resolve(meta: PreviewMeta, mode: Mode): SandboxAdapter["id"] | undefined {
    const cad = cadAdapter(meta.ext);
    if (cad) return cad;
    if (/^(glb|gltf|obj|stl|3mf|mtl)$/i.test(meta.ext)) return "model";
    if (/^(zip|ofd|svg|tiff?|heic|heif|xmind|drawio)$/i.test(meta.ext)) return "formats";
    if (
      /^csv$/i.test(meta.ext) &&
      (mode !== "edit" ||
        meta.size > segmentLimit ||
        /charset\s*=\s*["']?(?!utf-?8\b)[a-z\d]/i.test(meta.mime))
    )
      return "formats";
    return undefined;
  }
}
export const previews = new PreviewAdapterRegistry();

export function ticketMeta(t: Ticket): PreviewMeta {
  return { ext: t.ext.toLowerCase(), mime: t.detectedMime, size: t.sizeBytes, label: t.fileName };
}
export function ticketAdapter(t: Ticket) {
  return previews.resolve(ticketMeta(t), canEdit(t) ? "edit" : "view");
}

export async function exactSegment(
  response: Response,
  start: number,
  length: number,
  total: number,
) {
  const declared = response.headers.get("content-length");
  if (
    response.status !== 206 ||
    !response.body ||
    response.headers.get("content-range") !== `bytes ${start}-${start + length - 1}/${total}` ||
    (declared !== null && declared !== String(length)) ||
    !["identity", null].includes(response.headers.get("content-encoding"))
  ) {
    await response.body?.cancel();
    throw new DocumentError(409, "RANGE_MISMATCH");
  }
  const reader = response.body.getReader();
  const buffer = new Uint8Array(length);
  let n = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (n + value.length > length) throw new DocumentError(409, "RANGE_MISMATCH");
      buffer.set(value, n);
      n += value.length;
    }
    if (n !== length) throw new DocumentError(409, "RANGE_TRUNCATED");
    return buffer.buffer;
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

export function rangeSource(
  size: number,
  fetchPart: (range: string, signal: AbortSignal) => Promise<Response>,
): ByteSource {
  return {
    async read(offset, length, signal) {
      signal.throwIfAborted();
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(length) ||
        length <= 0 ||
        length > segmentLimit ||
        offset + length > size
      )
        throw new RangeError("无效的文件区间");
      const response = await fetchPart(`bytes=${offset}-${offset + length - 1}`, signal);
      const bytes = await exactSegment(response, offset, length, size);
      signal.throwIfAborted();
      return bytes;
    },
  };
}

export function documentSource(t: Ticket): ByteSource {
  const expected = `/api/v1/torchling/doc-stream/${encodeURIComponent(t.docId)}/content?rev=${encodeURIComponent(t.revisionId)}`;
  if (t.contentUrl !== expected || t.security_state !== "verified")
    throw new DocumentError(422, "INVALID_SOURCE");
  const source = rangeSource(t.sizeBytes, (range, signal) =>
    stream(t, signal, t.contentUrl, undefined, range),
  );
  return {
    async read(offset, length, signal) {
      const data = await source.read(offset, length, signal);
      requireActive(t, signal);
      return data;
    },
  };
}
