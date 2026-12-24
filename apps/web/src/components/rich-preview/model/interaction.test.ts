import { expect, it } from "vitest";
import type { Camera, Hit } from "./interaction";
import { distance, initialCamera, offset, pick, project } from "./interaction";
import { parseObj } from "./obj-mtl";
import type { Part } from "./scene";

const straight: Camera = { ...initialCamera, pitch: 0, yaw: 0 };
const parse = (s: string) => parseObj(new TextEncoder().encode(s));
const layers = parse(
  "o rear\nv 0 0 0\nv 4 0 0\nv 0 4 0\nf 1 2 3\no front\nv 0 0 5\nv 4 0 5\nv 0 4 5\nf 4 5 6",
);
it("passes the ray through clipped front faces and culls the same half-space for every axis", () => {
  const target: Hit = { point: [1, 1, 0], part: layers.parts[0] as Part };
  const hit = (camera: Camera) =>
    pick(layers, camera, 760, 380, ...project(layers, camera, 760, 380, target));
  expect(hit(straight)?.point[2]).toBe(5);
  expect(hit({ ...straight, clip: { axis: 2, fraction: 0.5 } })?.point[2]).toBe(0);
  for (const axis of [0, 1] as const)
    expect(hit({ ...straight, clip: { axis, fraction: 0.1 } })).toBeUndefined();
});
it("preserves source distance across different exploded parts and reversible view changes", () => {
  const scene = parse(
    "o a\nv 0 0 0\nv 2 0 0\nv 0 2 0\nf 1 2 3\no b\nv 3 4 0\nv 5 4 0\nv 3 6 0\nf 4 5 6",
  );
  const before = scene.positions.slice();
  for (const explode of [0, 0.36, 1, 0]) {
    const camera = { ...initialCamera, explode, zoom: 0.8 };
    const get = (i: number, x: number, y: number) => {
      const expected: Hit = { part: scene.parts[i] as Part, point: [x, y, 0] };
      const hit = pick(scene, camera, 800, 520, ...project(scene, camera, 800, 520, expected));
      expect(hit?.part.node).toBe(i);
      return hit as Hit;
    };
    const a = get(0, 0.5, 0.5),
      b = get(1, 3.5, 4.5);
    expect(distance(a, b)).toBeCloseTo(5, 11);
    expect(offset(scene, b.part, explode)[0]).toBeCloseTo(1.5 * explode, 12);
  }
  expect(scene.positions).toEqual(before);
});
it("keeps subunit geometry measurable far from the origin", () => {
  const scene = parse("v 1000000000 0 0\nv 1000000001 0 0\nv 1000000000 1 0\nf 1 2 3");
  const get = (x: number) =>
    pick(
      scene,
      straight,
      500,
      500,
      ...project(scene, straight, 500, 500, {
        part: scene.parts[0] as Part,
        point: [1e9 + x, 0.1, 0],
      }),
    ) as Hit;
  expect(distance(get(0.25), get(0.75))).toBeCloseTo(0.5, 7);
});
