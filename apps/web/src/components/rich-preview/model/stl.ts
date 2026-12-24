import type { Vec3 } from "./scene";
import { check, lines, MAX_BYTES, MAX_TRIANGLES, numberValue, SceneBuilder } from "./scene";

export function parseStl(bytes: Uint8Array) {
  check(bytes.length > 0 && bytes.length <= MAX_BYTES);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0;
  const builder = new SceneBuilder();
  // Binary headers may also start with "solid".
  if (count > 0 && bytes.length === 84 + count * 50) {
    check(count <= MAX_TRIANGLES);
    const triple = (offset: number): Vec3 => [
      view.getFloat32(offset, true),
      view.getFloat32(offset + 4, true),
      view.getFloat32(offset + 8, true),
    ];
    for (let i = 0; i < count; i++) check(triple(84 + i * 50).every(Number.isFinite));
    builder.mesh(builder.node("STL"), {
      count: count * 3,
      point: (i) => triple(96 + Math.floor(i / 3) * 50 + (i % 3) * 12),
    });
  } else {
    const input = lines(bytes);
    const next = () => input.next().value as string | undefined;
    function requireLine() {
      const line = next();
      check(line);
      return line;
    }
    let total = 0;
    for (let solid = next(); solid; solid = next()) {
      check(/^solid(?:\s|$)/i.test(solid));
      const node = builder.node(solid.slice(5).trim() || "STL");
      const points: number[] = [];
      for (let line = requireLine(); !/^endsolid(?:\s|$)/i.test(line); line = requireLine()) {
        check(++total <= MAX_TRIANGLES);
        const facet = line.split(/\s+/);
        check(
          facet.length === 5 &&
            facet[0]?.toLowerCase() === "facet" &&
            facet[1]?.toLowerCase() === "normal",
        );
        facet.slice(2).forEach(numberValue);
        check(/^outer\s+loop$/i.test(requireLine()));
        for (let i = 0; i < 3; i++) {
          const fields = requireLine().split(/\s+/);
          check(fields.length === 4 && fields[0]?.toLowerCase() === "vertex");
          points.push(...fields.slice(1).map(numberValue));
        }
        check(/^endloop$/i.test(requireLine()) && /^endfacet$/i.test(requireLine()));
      }
      builder.mesh(node, {
        count: points.length / 3,
        point: (i) => points.slice(i * 3, i * 3 + 3) as Vec3,
      });
    }
  }
  return builder.build();
}
