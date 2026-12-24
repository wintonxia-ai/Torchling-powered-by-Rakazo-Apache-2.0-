import type { Resources } from "./gltf";
import type { Vec3 } from "./scene";
import {
  check,
  lines,
  MAX_BYTES,
  MAX_TRIANGLES,
  numberValue,
  SceneBuilder,
  safePath,
} from "./scene";

function* records(bytes: Uint8Array) {
  for (const raw of lines(bytes)) {
    const line = raw.split("#", 1)[0]?.trim();
    if (!line) continue;
    const [key, ...fields] = line.split(/\s+/);
    check(key && fields.length > 0 && !/[<>]/.test(line));
    yield { key, fields, name: fields.join(" ") };
  }
}
export function parseMtl(bytes: Uint8Array) {
  const result = new Map<string, number[]>();
  let color: number[] | undefined;
  let textures = false;
  for (const { key, fields, name } of records(bytes)) {
    if (key === "newmtl") {
      check(name.length <= 512 && !result.has(name) && result.size < 16384);
      color = [0.8, 0.8, 0.8, 0, 0, 0];
      result.set(name, color);
      continue;
    }
    check(color);
    if (/^(?:Ka|Kd|Ks|Ke|Tf)$/.test(key)) {
      const values = fields.map(numberValue);
      check(values.length === 3 && values.every((n) => n >= 0 && n <= 1e6));
      if (key === "Kd" || key === "Ke") color.splice(key === "Kd" ? 0 : 3, 3, ...values);
    } else if (/^(?:d|Tr|illum|Ns|Ni|Pr|Pm|Ps|Pc|Pcr|aniso|anisor)$/.test(key)) {
      check(fields.length === 1);
      numberValue(name);
    } else {
      check(/^(?:map_\w+|bump|norm|disp|decal|refl)$/i.test(key));
      safePath(name);
      textures = true;
    }
  }
  check(result.size);
  return { materials: result, textures };
}

function reference(value: string | undefined, count: number) {
  check(value && /^-?\d+$/.test(value));
  const n = Number(value);
  check(n !== 0 && Math.abs(n) <= count);
  return n < 0 ? count + n : n - 1;
}

export function parseObj(bytes: Uint8Array, resources?: Resources) {
  const builder = new SceneBuilder();
  const materials = new Map<string, number[]>();
  const libs = new Set<string>();
  let total = 0;
  const vertices: number[] = [];
  let normals = 0,
    uvs = 0,
    triangles = 0;
  const groups: { node: number; indices: number[]; material: string }[] = [];
  let material = "",
    node: number | undefined,
    object: number | null = null;
  for (const { key, fields, name } of records(bytes)) {
    switch (key) {
      case "v": {
        check([3, 4, 6, 7].includes(fields.length) && vertices.length < MAX_TRIANGLES * 9);
        const [x, y, z, ...other] = fields.map(numberValue) as [
          number,
          number,
          number,
          ...number[],
        ];
        const w = fields.length === 4 ? (other[0] as number) : 1;
        check(w !== 0);
        vertices.push(x / w, y / w, z / w);
        break;
      }
      case "vt":
        check(fields.length <= 3);
        fields.forEach(numberValue);
        uvs++;
        break;
      case "vn":
        check(fields.length === 3);
        fields.forEach(numberValue);
        normals++;
        break;
      case "s":
        check(/^(?:off|on|\d+)$/.test(name));
        break;
      case "o":
        object = builder.node(name);
        node = object;
        break;
      case "g":
        node = builder.node(name, object);
        break;
      case "mtllib": {
        const path = safePath(name);
        check(/\.mtl$/i.test(path) && libs.size < 128);
        if (libs.has(path)) break;
        libs.add(path);
        const data = resources?.get(path);
        if (!data) {
          builder.warnings.add("缺少已授权的 MTL 材质文件，使用默认颜色");
          break;
        }
        total += data.length;
        check(total <= MAX_BYTES);
        const lib = parseMtl(data);
        for (const [id, color] of lib.materials) materials.set(id, color);
        if (lib.textures) builder.warnings.add("未加载纹理，仅显示基础材质");
        break;
      }
      case "usemtl":
        check(name.length <= 512);
        material = name;
        break;
      case "f": {
        triangles += fields.length - 2;
        check(fields.length >= 3 && fields.length <= 4096 && triangles <= MAX_TRIANGLES);
        const face = fields.map((field) => {
          const ids = field.split("/");
          check(ids.length <= 3 && ids.at(-1));
          if (ids[1]) reference(ids[1], uvs);
          if (ids[2]) reference(ids[2], normals);
          return reference(ids[0], vertices.length / 3);
        });
        node ??= builder.node("OBJ");
        let group = groups.at(-1);
        if (!group || group.node !== node || group.material !== material) {
          check(groups.length < 16384);
          group = { node, indices: [], material };
          groups.push(group);
        }
        for (let i = 2; i < face.length; i++)
          group.indices.push(face[0] as number, face[i - 1] as number, face[i] as number);
        break;
      }
      default:
        throw Error("不支持此 OBJ 记录");
    }
  }
  for (const group of groups) {
    const colors = materials.get(group.material);
    if (group.material && !colors && (materials.size > 0 || !libs.size))
      builder.warnings.add("部分材质缺失，使用默认颜色");
    builder.mesh(group.node, {
      count: group.indices.length,
      colors,
      point: (i) => {
        const p = (group.indices[i] as number) * 3;
        return vertices.slice(p, p + 3) as Vec3;
      },
    });
  }
  return builder.build("模型单位", materials.size);
}
