import { expect, expectTypeOf, it } from "vitest";
import type { SandboxAdapter } from "../clients/file-preview.js";
import type { IDwgConverterProvider, SandboxTools } from "./cad-preview.js";
import {
  bomRow,
  cadAssetId,
  cadBom,
  cadDiagnosticCode,
  cadExtension,
  cadFailureCode,
  cadFontShard,
  cadJob,
  cadJobRequest,
  cadJobStatus,
  cadManifest,
  cadPart,
  cadPartKind,
  cadSummary,
  cadView,
  cadViewAxes,
  createCadPreviewVectors,
  dwgCapabilities,
  dwgConversionInput,
  dwgConversionResult,
  dwgDiagnostics,
  previewRoute,
} from "./cad-preview.js";
import { documentOpenTicket } from "./core.js";

const vectors = createCadPreviewVectors();
const { manifest, drawing, bom, request, succeeded, missingPart } = vectors;
const thumb = { kind: "thumb", mime: "image/webp", size: 256 };

it("keeps the route, extension and diagnostic vocabularies closed", () => {
  expect(cadExtension.options).toEqual([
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
  expect(cadExtension.safeParse(".dwg").success).toBe(false);
  expect(previewRoute.options).toEqual(["local", "cloud", "readonly", "metadata"]);
  expect(previewRoute.safeParse("edit").success).toBe(false);
  for (const code of [
    "tianzheng",
    "aec",
    "missing_glyph",
    "missing_font",
    "high_version",
    "proxy_object",
  ]) {
    expect(cadDiagnosticCode.parse(code)).toBe(code);
  }
  for (const code of [
    "limit_exceeded",
    "encrypted",
    "multi_volume",
    "revoked",
    "expired",
    "unsupported_version",
  ]) {
    expect(cadFailureCode.parse(code)).toBe(code);
  }
  expect(cadFailureCode.safeParse("stdout").success).toBe(false);
  expect(cadDiagnosticCode.safeParse("stderr").success).toBe(false);
});

it("accepts only pinned worker, runtime and font identifiers", () => {
  expect(cadFontShard.options).toEqual(
    [108, 112, 113, 114, 116, 117, 118, 119].map((n) => `font-sc-${n}`),
  );
  expect(cadAssetId.options).toEqual([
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
  expect(cadFontShard.safeParse("font-sc-115").success).toBe(false);
  for (const key of ["font-sc-115", "../ifc-js", "https://example.invalid/font", "msg-worker?x=1"])
    expect(cadAssetId.safeParse(key).success).toBe(false);
});

it("provides isolated ASCII drawing, assembly and orthographic samples", () => {
  const copy = createCadPreviewVectors();
  expect(copy).toEqual(vectors);
  expect(copy.views[0]).not.toBe(vectors.views[0]);
  expect(copy.bom.rows[0]).not.toBe(bom.rows[0]);
  expect(new TextEncoder().encode(copy.dxf).length).toBe(drawing.parts[0]?.size);
  expect(copy.dxf).toMatch(/^0\nSECTION\n2\nENTITIES\n0\nLINE\n[\s\S]*0\nENDSEC\n0\nEOF\n$/);
  expect(cadView.options).toEqual(["front", "back", "left", "right", "top", "bottom"]);
  expect(copy.views.map((v) => v.kind)).toEqual(cadView.options);
  expect(cadView.safeParse("perspective").success).toBe(false);
  expect(Object.keys(cadViewAxes)).toEqual(cadView.options);
  expect(new Set(Object.values(cadViewAxes).map(([axis]) => axis)).size).toBe(6);
  for (const [axis, up] of Object.values(cadViewAxes)) expect(axis[1]).not.toBe(up[1]);
  expect(cadPartKind.options).toEqual(["glb", "dxf", "bom", ...cadView.options, "thumb"]);
  expect(cadPartKind.safeParse("source").success).toBe(false);
});

it("pairs every part with a fixed MIME and a bounded integer length", () => {
  const MiB = 1024 * 1024;
  const limits: Record<string, number> = { glb: 32, dxf: 15, bom: 2 };
  for (const part of [...manifest.parts, ...drawing.parts, thumb]) {
    const max = (limits[part.kind] ?? 4) * MiB;
    expect(cadPart.parse({ ...part, size: max }).size).toBe(max);
    for (const change of [
      { size: max + 1 },
      { size: 0 },
      { size: 1.5 },
      { mime: "text/html" },
      { url: "/object" },
    ])
      expect(cadPart.safeParse({ ...part, ...change }).success).toBe(false);
  }
});

it("rejects duplicate, mixed, incomplete and falsely complete generations", () => {
  expect(cadManifest.parse(drawing)).toEqual(drawing);
  expect(cadManifest.parse(manifest)).toEqual(manifest);
  const full = [...manifest.parts, thumb];
  expect(cadManifest.parse({ ...manifest, parts: full }).parts).toHaveLength(9);
  for (const parts of [
    [],
    [thumb],
    missingPart.parts,
    manifest.parts.slice(1),
    [...manifest.parts, manifest.parts[0]],
    [...manifest.parts, ...drawing.parts],
  ])
    expect(cadManifest.safeParse({ ...manifest, parts }).success).toBe(false);
  for (const change of [
    { generation: "../x" },
    { cacheKey: "x" },
    { warnings: ["missing_part"] },
    { warnings: ["aec", "aec"] },
  ])
    expect(cadManifest.safeParse({ ...manifest, ...change }).success).toBe(false);
});

it("limits summaries to authorized descriptors and distinguishes partial views", () => {
  const partial = { route: "readonly", warnings: ["missing_part"], parts: missingPart.parts };
  expect(cadSummary.parse(partial)).toEqual(partial);
  expect(cadSummary.safeParse({ ...partial, route: "cloud" }).success).toBe(false);
  const cloud = { route: "cloud", warnings: [], parts: manifest.parts };
  expect(Object.isFrozen(cadSummary.parse(cloud).parts)).toBe(true);
  for (const field of ["scopeToken", "jobId", "generation", "org", "path", "url"])
    expect(cadSummary.safeParse({ ...cloud, [field]: "hidden" }).success).toBe(false);
  for (const route of ["local", "metadata"]) {
    expect(cadSummary.parse({ route, warnings: [], parts: [] }).route).toBe(route);
    expect(cadSummary.safeParse({ ...cloud, route }).success).toBe(false);
  }
});

it("accepts only a revision and an allowed intent at the request boundary", () => {
  expect(cadJobRequest.parse(request)).toEqual(request);
  expect(cadJobRequest.parse({ ...request, intent: "dxf" }).intent).toBe("dxf");
  for (const change of [
    { revisionId: "stale" },
    { intent: "execute" },
    { org: "test" },
    { profile: "test" },
  ])
    expect(cadJobRequest.safeParse({ ...request, ...change }).success).toBe(false);
});

it("keeps job states disjoint and withholds output on failure or revocation", () => {
  const { jobId } = succeeded;
  const jobs = [
    { jobId, status: "queued" },
    { jobId, status: "running" },
    succeeded,
    { jobId, status: "failed", reason: "invalid_output" },
    { jobId, status: "timed_out" },
    { jobId, status: "cancelled" },
    vectors.queueFull,
    vectors.revoked,
    vectors.expired,
  ];
  expect([...new Set(jobs.map((j) => j.status))]).toEqual(cadJobStatus.options);
  expect(cadJobStatus.safeParse("ready").success).toBe(false);
  for (const job of jobs) expect(cadJob.parse(job)).toEqual(job);
  for (const job of [
    { jobId, status: "succeeded" },
    { ...succeeded, manifest: missingPart },
    { ...succeeded, status: "running" },
    { ...vectors.revoked, manifest },
    { jobId, status: "failed" },
    { ...vectors.queueFull, reason: "timed_out" },
    { ...succeeded, jobId: "token" },
    { ...succeeded, stderr: "raw" },
  ])
    expect(cadJob.safeParse(job).success).toBe(false);
});

it("preserves unknown BOM properties as null and rejects invalid instance counts and fields", () => {
  expect(cadBom.parse(bom)).toEqual(bom);
  const row = bom.rows[0];
  expect(bomRow.parse({ ...row, basis: "geometry", quantity: null }).material).toBeNull();
  for (const change of [
    { quantity: -1 },
    { quantity: 0.5 },
    { name: "\u0000" },
    { name: " " },
    { material: "a".repeat(161) },
    { basis: "triangles" },
    { schemaVersion: 2 },
    { instanceId: undefined },
    { parentId: row?.partId },
    { cost: 1 },
  ])
    expect(bomRow.safeParse({ ...row, ...change }).success).toBe(false);
  for (const change of [
    { rows: [row, row] },
    { unit: undefined },
    { sourceRevisionId: "stale" },
    { link: "object" },
  ])
    expect(cadBom.safeParse({ ...bom, ...change }).success).toBe(false);
});

async function* bytes() {
  yield new TextEncoder().encode(vectors.dxf);
}
const capabilities = { version: "1.0.0", versions: ["AC1032"], output: "dxf" };
const diagnostics = {
  version: "AC1032",
  quality: "partial",
  skipped: 1,
  warnings: ["proxy_object"],
};

it("lets a provider consume an abortable byte stream and return a readonly DXF stream", async () => {
  const controller = new AbortController();
  const provider: IDwgConverterProvider = {
    capabilities: dwgCapabilities.parse(capabilities),
    async convert({ signal, input }) {
      signal.throwIfAborted();
      return dwgConversionResult.parse({ ok: true, kind: "dxf", output: input, diagnostics });
    },
  };
  const input = dwgConversionInput.parse({
    input: bytes(),
    version: "AC1032",
    signal: controller.signal,
  });
  const result = await provider.convert(input);
  expect(result.ok).toBe(true);
  expect(Object.isFrozen(result)).toBe(true);
  if (result.ok) expect(result.output).toBe(input.input);
  controller.abort();
  await expect(provider.convert(input)).rejects.toMatchObject({ name: "AbortError" });
});

it("rejects executable options, non-stream inputs and raw provider diagnostics", () => {
  const input = { input: bytes(), version: "AC1032", signal: new AbortController().signal };
  for (const change of [{ versions: [] }, { version: "/opt/exe" }, { output: "svg" }, { argv: [] }])
    expect(dwgCapabilities.safeParse({ ...capabilities, ...change }).success).toBe(false);
  for (const change of [{ version: "R1" }, { input: "path" }, { signal: {} }, { url: "file" }])
    expect(dwgConversionInput.safeParse({ ...input, ...change }).success).toBe(false);
  expect(dwgDiagnostics.parse(diagnostics)).toEqual(diagnostics);
  for (const change of [{ skipped: -1 }, { quality: "lossless" }, { stderr: "log" }])
    expect(dwgDiagnostics.safeParse({ ...diagnostics, ...change }).success).toBe(false);
  const failure = { ok: false, reason: "unsupported_version", diagnostics };
  expect(dwgConversionResult.parse(failure)).toEqual(failure);
  for (const change of [{ output: bytes() }, { reason: "log" }])
    expect(dwgConversionResult.safeParse({ ...failure, ...change }).success).toBe(false);
  for (const result of [
    { ok: true, kind: "exe", output: bytes() },
    { ok: true, kind: "dxf", output: "url" },
  ])
    expect(dwgConversionResult.safeParse({ ...result, diagnostics }).success).toBe(false);
});

it("extends mount only through an optional sixth parameter and leaves tickets strict", () => {
  expectTypeOf<Parameters<SandboxAdapter["mount"]>[5]>().toEqualTypeOf<SandboxTools | undefined>();
  expectTypeOf<SandboxAdapter["id"]>().toEqualTypeOf<
    "formats" | "model" | "cad2d" | "cad3d" | "bim" | "cadcloud" | "extra"
  >();
  const ticket = {
    docId: succeeded.jobId,
    revisionId: request.revisionId,
    revisionNo: 1,
    etag: "example-etag",
    fileName: "part.step",
    ext: "step",
    detectedMime: "model/step",
    sizeBytes: 128,
    namespace: "torchling-attachments",
    sourceLabel: "example",
    ticketId: manifest.generation,
    isPinnedHistoricalRevision: false,
    derivedPerm: "read",
    canDownload: false,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: false,
    scopeToken: "A".repeat(43),
    globalAclEpoch: 1,
    userAclEpoch: 1,
    expiresAt: "2030-01-01T00:00:00Z",
    contentUrl: "/content",
    annotationsUrl: "/notes",
    wsRevokeChannel: { topic: "doc.acl:test", subscriptionToken: "test" },
  };
  expect(documentOpenTicket.parse(ticket)).toEqual(ticket);
  expect(documentOpenTicket.safeParse({ ...ticket, manifest }).success).toBe(false);
});
