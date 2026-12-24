import { expect, it } from "vitest";
import { MAX_TRIANGLES } from "../model/scene";
import { countTriangles, inspectStepHeader, mapMeshes } from "./scene-map";

it("maps indexed triangles into ModelScene with Float64 positions", () => {
  const scene = mapMeshes({
    unit: "mm",
    meshes: [
      {
        name: "tri",
        positions: [0, 0, 0, 2, 0, 0, 0, 3, 0],
        indices: [0, 1, 2],
      },
    ],
  });
  expect(scene.triangles).toBe(1);
  expect(scene.positions).toBeInstanceOf(Float64Array);
  expect(Array.from(scene.positions.slice(0, 3))).toEqual([0, 0, 0]);
  expect(scene.unit).toBe("mm");
});

it("rejects overflow triangle counts and invalid STEP headers", () => {
  const indices = new Uint32Array((MAX_TRIANGLES + 1) * 3);
  expect(() =>
    countTriangles([{ name: "big", positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices }]),
  ).toThrow(/40 万/);
  expect(() => inspectStepHeader(new TextEncoder().encode("not-step"), "step")).toThrow(/STEP/);
  const ifc =
    "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
  expect(() => inspectStepHeader(new TextEncoder().encode(ifc), "step")).toThrow(/IFC/);
  const step =
    "ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('AUTOMOTIVE_DESIGN'));\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n";
  expect(() => inspectStepHeader(new TextEncoder().encode(step), "step")).not.toThrow();
});
