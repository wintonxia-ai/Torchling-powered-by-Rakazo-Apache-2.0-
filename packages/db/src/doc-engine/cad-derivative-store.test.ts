import { createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { expect, it } from "vitest";
import { parseCadRecord } from "./cad-derivative-store.js";

it("validates stored manifests, generation, byte counts and every internal digest", () => {
  const { drawing: manifest } = createCadPreviewVectors(),
    sha = "f".repeat(64),
    data = { manifest, digests: { dxf: sha } },
    n = manifest.parts[0]?.size ?? 0;
  expect(parseCadRecord("job", data, manifest.generation, n, "dxf")).toEqual(data);
  for (const invalid of [
    { manifest, digests: {} },
    { ...data, path: "private" },
    { manifest, digests: { dxf: sha, glb: sha } },
  ])
    expect(() => parseCadRecord("job", invalid, manifest.generation, n, "dxf")).toThrow();
  expect(() => parseCadRecord("job", data, "other", n, "dxf")).toThrow();
  expect(() => parseCadRecord("job", data, manifest.generation, n + 1, "dxf")).toThrow();
});
