import { z } from "zod";

export type { SandboxTools } from "../clients/file-preview.js";

const MiB = 1024 * 1024;
export const cadExtension = z.enum([
  "dxf",
  "dwg",
  "step",
  "stp",
  "iges",
  "igs",
  "ifc",
  "vsdx",
  "eml",
  "msg",
  "7z",
  "rar",
  "mpp",
]);
export type CadExtension = z.infer<typeof cadExtension>;
export const previewRoute = z.enum(["local", "cloud", "readonly", "metadata"]);
export type PreviewRoute = z.infer<typeof previewRoute>;

export const cadFailureCode = z.enum([
  "invalid_format",
  "unsupported_format",
  "unsupported_version",
  "limit_exceeded",
  "encrypted",
  "multi_volume",
  "missing_part",
  "invalid_output",
  "conversion_failed",
  "capability_disabled",
  "resource_pressure",
  "queue_full",
  "quota_exceeded",
  "revision_changed",
  "expired",
  "revoked",
  "offline",
  "timed_out",
  "cancelled",
]);
export type CadFailureCode = z.infer<typeof cadFailureCode>;
export const cadDiagnosticCode = z.enum([
  "tianzheng",
  "aec",
  "proxy_object",
  "missing_font",
  "missing_glyph",
  "high_version",
  "unsupported_entity",
  "external_reference",
  "skipped_objects",
  "unverified",
  "geometry_only",
  "unknown_units",
  "simplified",
  "missing_part",
  "limit_exceeded",
  "encrypted",
  "multi_volume",
  "text_unavailable",
]);
export type CadDiagnosticCode = z.infer<typeof cadDiagnosticCode>;
const warnings = z
  .array(cadDiagnosticCode)
  .max(cadDiagnosticCode.options.length)
  .refine((codes) => new Set(codes).size === codes.length)
  .readonly();

export const cadFontShard = z.enum([
  "font-sc-108",
  "font-sc-112",
  "font-sc-113",
  "font-sc-114",
  "font-sc-116",
  "font-sc-117",
  "font-sc-118",
  "font-sc-119",
]);
export const cadAssetId = z.enum([
  "dxf-worker",
  "step-worker",
  "ifc-worker",
  "eml-worker",
  "msg-worker",
  "occt-js",
  "occt-wasm",
  "ifc-js",
  "ifc-wasm",
  ...cadFontShard.options,
]);
export type CadAssetId = z.infer<typeof cadAssetId>;

export const cadView = z.enum(["front", "back", "left", "right", "top", "bottom"]);
export type CadView = z.infer<typeof cadView>;
// Model normalized to Z-up. Each pair is [camera position axis, screen up].
export const cadViewAxes = {
  front: ["-Y", "+Z"],
  back: ["+Y", "+Z"],
  left: ["-X", "+Z"],
  right: ["+X", "+Z"],
  top: ["+Z", "+Y"],
  bottom: ["-Z", "-Y"],
} as const satisfies Record<CadView, readonly [string, string]>;
export const cadPartKind = z.enum(["glb", "dxf", "bom", ...cadView.options, "thumb"]);
export type CadPartKind = z.infer<typeof cadPartKind>;

const size = z.int().positive();
export const cadPart = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("glb"),
      mime: z.literal("model/gltf-binary"),
      size: size.max(32 * MiB),
    }),
    z.strictObject({
      kind: z.literal("dxf"),
      mime: z.literal("image/vnd.dxf"),
      size: size.max(15 * MiB),
    }),
    z.strictObject({
      kind: z.literal("bom"),
      mime: z.literal("application/json"),
      size: size.max(2 * MiB),
    }),
    z.strictObject({ kind: cadView, mime: z.literal("image/png"), size: size.max(4 * MiB) }),
    z.strictObject({
      kind: z.literal("thumb"),
      mime: z.literal("image/webp"),
      size: size.max(4 * MiB),
    }),
  ])
  .readonly();
export type CadPart = z.infer<typeof cadPart>;
const parts = z
  .array(cadPart)
  .max(cadPartKind.options.length)
  .refine((items) => {
    const keys = new Set(items.map((p) => p.kind));
    return (
      keys.size === items.length &&
      items.reduce((total, p) => total + p.size, 0) <= 64 * MiB &&
      (!keys.has("dxf") || items.every((p) => p.kind === "dxf" || p.kind === "thumb"))
    );
  })
  .readonly();
function complete(items: readonly CadPart[]) {
  const keys = new Set(items.map((p) => p.kind));
  return (
    keys.has("dxf") ||
    (keys.has("glb") && keys.has("bom") && cadView.options.every((view) => keys.has(view)))
  );
}

// One immutable generation per manifest. A partial set is never a successful conversion.
export const cadManifest = z
  .strictObject({
    generation: z.uuid(),
    parts,
    warnings,
  })
  .refine((m) => complete(m.parts) && !m.warnings.includes("missing_part"))
  .readonly();
export type CadManifest = z.infer<typeof cadManifest>;

// Only the parent holds generation, job and ticket identifiers. It must reauthorize every read.
export const cadSummary = z
  .strictObject({
    route: previewRoute,
    parts,
    warnings,
  })
  .refine((s) => {
    if (s.route === "cloud") return complete(s.parts) && !s.warnings.includes("missing_part");
    if (s.route === "readonly") return true;
    return s.parts.length === 0;
  })
  .readonly();
export type CadSummary = z.infer<typeof cadSummary>;

export const cadJobRequest = z.strictObject({
  revisionId: z.uuid(),
  intent: z.enum(["dxf", "model"]),
});
export type CadJobRequest = z.infer<typeof cadJobRequest>;
export const cadJobStatus = z.enum([
  "queued",
  "running",
  "succeeded",
  "failed",
  "timed_out",
  "cancelled",
  "blocked",
]);
export type CadJobStatus = z.infer<typeof cadJobStatus>;
const jobId = z.uuid();
export const cadJob = z.discriminatedUnion("status", [
  z.strictObject({ jobId, status: cadJobStatus.extract(["queued", "running"]) }),
  z.strictObject({ jobId, status: cadJobStatus.extract(["succeeded"]), manifest: cadManifest }),
  z.strictObject({
    jobId,
    status: cadJobStatus.extract(["failed", "blocked"]),
    reason: cadFailureCode.exclude(["timed_out", "cancelled"]),
  }),
  z.strictObject({ jobId, status: cadJobStatus.extract(["timed_out", "cancelled"]) }),
]);
export type CadJob = z.infer<typeof cadJob>;

const label = z
  .string()
  .min(1)
  .max(160)
  .refine((s) => s.trim().length > 0 && !/[\p{Cc}\p{Cf}]/u.test(s));
const schemaVersion = z.literal(1);
export const bomRow = z
  .strictObject({
    schemaVersion,
    partId: label,
    parentId: label.nullable(),
    instanceId: label,
    sourceId: label.nullable(),
    name: label.nullable(),
    category: label.nullable(),
    quantity: z.int().positive().nullable(),
    material: label.nullable(),
    basis: z.enum(["assembly", "instance", "geometry"]),
    warnings,
  })
  .refine((row) => row.partId !== row.parentId);
export type BomRow = z.infer<typeof bomRow>;
export const cadBom = z
  .strictObject({
    schemaVersion,
    sourceRevisionId: z.uuid(),
    unit: label.nullable(),
    rows: z.array(bomRow).max(10_000),
  })
  .refine((bom) => new Set(bom.rows.map((row) => row.instanceId)).size === bom.rows.length);
export type CadBom = z.infer<typeof cadBom>;

const dwgVersion = z.string().regex(/^AC[0-9]{4}$/);
export const dwgCapabilities = z
  .strictObject({
    version: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._+-]{0,63}$/),
    versions: z.array(dwgVersion).min(1).max(64).readonly(),
    output: z.literal("dxf"),
  })
  .readonly();
export type DwgCapabilities = z.infer<typeof dwgCapabilities>;

// Streams and abort signals are local capabilities, never JSON or caller-supplied paths.
// The consumer validates each chunk, total bytes and DXF structure while reading.
const byteStream = z.custom<AsyncIterable<Uint8Array>>(
  (value) =>
    typeof value === "object" &&
    value !== null &&
    Symbol.asyncIterator in value &&
    typeof value[Symbol.asyncIterator] === "function",
);
export const dwgConversionInput = z
  .strictObject({
    input: byteStream,
    version: dwgVersion,
    signal: z.instanceof(AbortSignal),
  })
  .readonly();
export type DwgConversionInput = z.infer<typeof dwgConversionInput>;
export const dwgDiagnostics = z
  .strictObject({
    version: dwgVersion,
    quality: z.enum(["partial", "unverified", "verified"]),
    skipped: z.int().nonnegative().nullable(),
    warnings,
  })
  .readonly();
export type DwgDiagnostics = z.infer<typeof dwgDiagnostics>;
export const dwgConversionResult = z
  .discriminatedUnion("ok", [
    z.strictObject({
      ok: z.literal(true),
      kind: z.literal("dxf"),
      output: byteStream,
      diagnostics: dwgDiagnostics,
    }),
    z.strictObject({ ok: z.literal(false), reason: cadFailureCode, diagnostics: dwgDiagnostics }),
  ])
  .readonly();
export type DwgConversionResult = z.infer<typeof dwgConversionResult>;
export interface IDwgConverterProvider {
  readonly capabilities: DwgCapabilities;
  convert(request: DwgConversionInput): Promise<DwgConversionResult>;
}

// Small independent contract samples. The sizes describe fixtures, not encoded GLB/PNG data.
export function createCadPreviewVectors() {
  const id = "10000000-0000-4000-8000-000000000001";
  const generation = "10000000-0000-4000-8000-000000000002";
  const revisionId = "10000000-0000-4000-8000-000000000003";
  const dxf =
    "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n";
  const bom: CadBom = {
    schemaVersion: 1,
    sourceRevisionId: revisionId,
    unit: "mm",
    rows: [
      {
        schemaVersion: 1,
        partId: "plate",
        parentId: null,
        instanceId: "p1",
        sourceId: null,
        name: "Plate",
        category: null,
        quantity: 1,
        material: null,
        basis: "instance",
        warnings: [],
      },
    ],
  };
  const views = cadView.options.map((kind) => ({ kind, mime: "image/png", size: 256 }) as const);
  const manifest: CadManifest = {
    generation,
    warnings: [],
    parts: [
      { kind: "glb", mime: "model/gltf-binary", size: 512 },
      { kind: "bom", mime: "application/json", size: JSON.stringify(bom).length },
      ...views,
    ],
  };
  const blocked = (reason: "queue_full" | "expired" | "revoked"): CadJob => ({
    jobId: id,
    status: "blocked",
    reason,
  });
  return {
    dxf,
    bom,
    views,
    manifest,
    drawing: {
      generation,
      parts: [{ kind: "dxf", mime: "image/vnd.dxf", size: dxf.length }],
      warnings: ["unverified"],
    } satisfies CadManifest,
    request: { revisionId, intent: "model" } satisfies CadJobRequest,
    succeeded: { jobId: id, status: "succeeded", manifest } satisfies CadJob,
    missingPart: { ...manifest, parts: manifest.parts.filter((p) => p.kind !== "bottom") },
    queueFull: blocked("queue_full"),
    expired: blocked("expired"),
    revoked: blocked("revoked"),
  };
}
