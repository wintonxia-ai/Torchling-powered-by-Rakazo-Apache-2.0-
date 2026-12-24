import type { ModelScene, Part, Vec3 } from "./scene";
import { minus, zero } from "./scene";

export type Clip = { axis: 0 | 1 | 2; fraction: number };
export type Camera = {
  yaw: number;
  pitch: number;
  zoom: number;
  wire: boolean;
  explode: number;
  clip?: Clip;
};
export type Hit = { point: Vec3; part: Part };
export const initialCamera: Camera = { yaw: 0.54, pitch: 0.58, zoom: 1, wire: false, explode: 0 };
export function distance(a: Hit, b: Hit) {
  return Math.hypot(...minus(a.point, b.point));
}
export function direction(scene: ModelScene, part: Part): Vec3 {
  return minus(part.center, scene.center);
}
export function offset(scene: ModelScene, part: Part, amount: number): Vec3 {
  const [x, y, z] = direction(scene, part);
  return [x * amount, y * amount, z * amount];
}
export function plane(scene: ModelScene, { clip, explode }: Camera) {
  const axis: Vec3 = [...zero];
  if (!clip) return [...axis, 1];
  axis[clip.axis] = 1;
  return [...axis, (clip.fraction - 0.5) * scene.size[clip.axis] * (1 + explode)];
}

// One orthographic basis for the shader, screen annotations and CPU rays.
export function projection(
  scene: ModelScene,
  { yaw, pitch, zoom, explode }: Camera,
  w: number,
  h: number,
) {
  const s = Math.sin(yaw),
    c = Math.cos(yaw),
    u = Math.sin(pitch),
    v = Math.cos(pitch);
  const right: Vec3 = [c, 0, -s],
    up: Vec3 = [-s * u, v, -c * u],
    eye: Vec3 = [s * v, u, c * v];
  const { size } = scene;
  const span = Math.hypot(...size);
  const extent = ([x, y, z]: Vec3) =>
    Math.abs(x) * size[0] + Math.abs(y) * size[1] + Math.abs(z) * size[2];
  const fit =
    (1.72 * zoom) /
    ((1 + explode * 0.8) *
      Math.max(extent(right) / w, extent(up) / h, span / (4 * Math.max(w, h))));
  return { right, up, eye, fit, depth: -1.8 / (span * (1 + explode)) };
}
function dot(a: Vec3, b: Vec3) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function project(scene: ModelScene, camera: Camera, w: number, h: number, hit: Hit) {
  const { right, up, fit } = projection(scene, camera, w, h);
  const d = offset(scene, hit.part, camera.explode);
  const p = minus(hit.point, scene.center).map((v, i) => v + (d[i] as number)) as Vec3;
  return [(w + dot(p, right) * fit) / 2, (h - dot(p, up) * fit) / 2] as const;
}
export function pick(
  scene: ModelScene,
  camera: Camera,
  w: number,
  h: number,
  x: number,
  y: number,
): Hit | undefined {
  const { right, up, eye, fit } = projection(scene, camera, w, h);
  const rayX = (2 * x - w) / fit,
    rayY = (h - 2 * y) / fit;
  const limit = plane(scene, camera)[3] as number;
  let best = -Infinity;
  let result: Hit | undefined;
  const p = scene.positions;
  for (const part of scene.parts) {
    const shift = offset(scene, part, camera.explode);
    const x0 = rayX - dot(shift, right),
      y0 = rayY - dot(shift, up);
    const center = minus(part.center, scene.center);
    const radius = Math.hypot(...part.size) / 2;
    if (Math.abs(dot(center, right) - x0) > radius || Math.abs(dot(center, up) - y0) > radius)
      continue;
    for (let i = part.first * 3; i < (part.first + part.count) * 3; i += 9) {
      // Intersect a parallel ray using the projected barycentric coordinates.
      const ax = p[i] as number,
        ay = p[i + 1] as number,
        az = p[i + 2] as number;
      const bx = (p[i + 3] as number) - ax,
        by = (p[i + 4] as number) - ay,
        bz = (p[i + 5] as number) - az;
      const cx = (p[i + 6] as number) - ax,
        cy = (p[i + 7] as number) - ay,
        cz = (p[i + 8] as number) - az;
      const sx = bx * right[0] + by * right[1] + bz * right[2],
        sy = bx * up[0] + by * up[1] + bz * up[2];
      const tx = cx * right[0] + cy * right[1] + cz * right[2],
        ty = cx * up[0] + cy * up[1] + cz * up[2];
      const det = sx * ty - sy * tx;
      if (!det) continue;
      const ox = ax - scene.center[0],
        oy = ay - scene.center[1],
        oz = az - scene.center[2];
      const dx = x0 - (ox * right[0] + oy * right[1] + oz * right[2]);
      const dy = y0 - (ox * up[0] + oy * up[1] + oz * up[2]);
      const s = (dx * ty - dy * tx) / det,
        t = (dy * sx - dx * sy) / det;
      if (s < 0 || t < 0 || s + t > 1) continue;
      const point: Vec3 = [ax + bx * s + cx * t, ay + by * s + cy * t, az + bz * s + cz * t];
      const { clip } = camera;
      if (clip && point[clip.axis] - scene.center[clip.axis] + shift[clip.axis] > limit) continue;
      const z = dot(minus(point, scene.center), eye) + dot(shift, eye);
      if (z > best) {
        best = z;
        result = { point, part };
      }
    }
  }
  return result;
}
