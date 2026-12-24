import type { PreviewMeta, SandboxAdapter } from "@rakazo/contracts";
import type {
  CadAssetId,
  CadPartKind,
  CadSummary,
  SandboxTools,
} from "@rakazo/contracts/cad-preview";
import { cadAssetId, cadPartKind, cadSummary } from "@rakazo/contracts/cad-preview";

type Id = SandboxAdapter["id"];
type Asset = { size: number; mime: string; sha256: string };
export type Inventory = { pages: readonly Id[]; manifest: Partial<Record<CadAssetId, Asset>> };
declare const __TORCHLING_CAD__: Inventory;
export const inventory: Inventory =
  typeof __TORCHLING_CAD__ === "undefined" ? { pages: [], manifest: {} } : __TORCHLING_CAD__;

export function permitsAsset(id: Id, ext: string, key: unknown): key is CadAssetId {
  if (!cadAssetId.safeParse(key).success || typeof key !== "string") return false;
  switch (id) {
    case "cad2d":
      return ext === "dxf" && (key === "dxf-worker" || key.startsWith("font-sc-"));
    case "cad3d":
      return (
        /^(step|stp|iges|igs)$/.test(ext) && ["step-worker", "occt-js", "occt-wasm"].includes(key)
      );
    case "bim":
      return ext === "ifc" && ["ifc-worker", "ifc-js", "ifc-wasm"].includes(key);
    case "extra":
      return (ext === "msg" || ext === "eml") && key === `${ext}-worker`;
    default:
      return false;
  }
}
export function permitsPart(id: Id, summary: CadSummary, key: unknown): key is CadPartKind {
  return (
    id === "cadcloud" &&
    summary.route === "cloud" &&
    cadPartKind.safeParse(key).success &&
    key !== "glb" &&
    key !== "dxf" &&
    key !== "thumb" &&
    summary.parts.some((p) => p.kind === key)
  );
}
export function installed(id: Id, meta: PreviewMeta, dist = inventory) {
  if (!dist.pages.includes(id)) return false;
  const needs: CadAssetId[] =
    id === "cad3d"
      ? ["step-worker", "occt-js", "occt-wasm"]
      : id === "bim"
        ? ["ifc-worker", "ifc-js", "ifc-wasm"]
        : id === "cad2d"
          ? ["dxf-worker"]
          : meta.ext === "msg"
            ? ["msg-worker"]
            : meta.ext === "eml"
              ? ["eml-worker"]
              : [];
  return needs.every((k) => !!dist.manifest[k] && permitsAsset(id, meta.ext, k));
}

async function checkedAsset(key: CadAssetId, asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted();
  const suffix = key.startsWith("font-") ? "woff2" : key.endsWith("-wasm") ? "wasm" : "js";
  const mime =
    suffix === "woff2" ? "font/woff2" : suffix === "wasm" ? "application/wasm" : "text/javascript";
  const { sha256, size } = asset;
  if (
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > 8 * 1048576 ||
    asset.mime !== mime
  )
    throw Error("资源清单无效");
  const response = await fetch(`/cad-assets/${sha256}.${suffix}`, {
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal,
  });
  const actual = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (
    response.status !== 200 ||
    response.redirected ||
    !response.body ||
    (actual !== mime && !(mime === "text/javascript" && actual === "application/javascript"))
  ) {
    await response.body?.cancel();
    throw Error("资源类型无效");
  }
  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let count = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      signal.throwIfAborted();
      if (count + value.length > size) throw Error("资源过大");
      bytes.set(value, count);
      count += value.length;
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  if (count !== size) throw Error("资源不完整");
  const actualHash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  signal.throwIfAborted();
  if (Array.from(actualHash, (x) => x.toString(16).padStart(2, "0")).join("") !== sha256)
    throw Error("资源校验失败");
  return bytes.buffer;
}

export function resources(
  id: Id,
  meta: PreviewMeta,
  summary: CadSummary,
  part?: SandboxTools["part"],
  dist = inventory,
): SandboxTools {
  const safe = cadSummary.parse(summary);
  return {
    summary: safe,
    async asset(key, signal) {
      if (!permitsAsset(id, meta.ext, key)) throw Error("资源未授权");
      const record = dist.manifest[key];
      if (!record) throw Error("资源未安装");
      return checkedAsset(key, record, signal);
    },
    async part(kind, signal) {
      signal.throwIfAborted();
      if (!part || !permitsPart(id, safe, kind)) throw Error("部件不可用");
      const expected = safe.parts.find((p) => p.kind === kind)!;
      const source = await part(kind, signal);
      if (source.size !== expected.size || source.mime !== expected.mime) throw Error("部件不匹配");
      signal.throwIfAborted();
      return source;
    },
  };
}
