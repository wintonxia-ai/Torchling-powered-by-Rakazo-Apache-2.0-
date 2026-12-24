import { rpcTransport } from "../query/rpc";

export type ArtifactTarget = { botId: string } | { groupId: string };

export function decodeArtifactBase64(contentBase64: string): Uint8Array {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function artifactResponse(target: ArtifactTarget, artifactId: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const response = await rpcTransport.fetch(
    new Request(new URL("/rpc/artifacts/get", location.origin), {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      headers: { "Content-Type": "application/json", Accept: "application/octet-stream" },
      body: JSON.stringify({ json: { ...target, artifactId } }),
    }),
    { context: {}, signal },
  );
  signal?.throwIfAborted();
  if (response.status !== 200) throw Error("无法读取附件，请重试");
  const type = response.headers.get("content-type")?.split(";")[0];
  if (type === "application/octet-stream") return response;
  // Older servers ignore Accept. Decode the original response only, never replay a request.
  if (type === "application/json") {
    const legacy = await response.json();
    signal?.throwIfAborted();
    if (typeof legacy?.json?.contentBase64 === "string")
      return new Response(new Uint8Array(decodeArtifactBase64(legacy.json.contentBase64)));
  }
  throw Error("附件响应无效");
}

export async function fetchArtifactBytes(
  target: ArtifactTarget,
  artifactId: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const response = await artifactResponse(target, artifactId, signal);
  const bytes = await response.arrayBuffer();
  signal?.throwIfAborted();
  return new Uint8Array(bytes);
}

export function downloadArtifactBytes(
  name: string,
  mimeType: string,
  bytes: Uint8Array,
  revoke: "immediate" | "deferred" = "deferred",
): void {
  const blob = new Blob([new Uint8Array(bytes)], { type: mimeType });
  downloadBlob(name, blob, revoke);
}

function downloadBlob(name: string, blob: Blob, revoke: "immediate" | "deferred") {
  const url = URL.createObjectURL(blob);
  try {
    downloadArtifactUrl(name, url);
  } finally {
    if (revoke === "immediate") URL.revokeObjectURL(url);
    else window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export function downloadArtifactUrl(name: string, url: string): void {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
}

export async function downloadArtifact(
  target: ArtifactTarget,
  artifactId: string,
  name: string,
  mimeType: string,
  signal?: AbortSignal,
): Promise<void> {
  const response = await artifactResponse(target, artifactId, signal);
  const blob = await response.blob();
  signal?.throwIfAborted();
  downloadBlob(name, blob.slice(0, blob.size, mimeType), "deferred");
}
