import { unzipSync, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import { fixture } from "../../../shell-v3/file-spaces/glb-fixture.test-support";
import { parseGlb, parseGltf } from "./gltf";
import { parseMtl, parseObj } from "./obj-mtl";
import { MAX_JSON } from "./scene";
import { parseStl } from "./stl";
import { parse3mf, read3mf } from "./three-mf";

const encode = (s: string) => new TextEncoder().encode(s);
it("retains child and assembly transforms, original bounds and glTF meters", () => {
  const scene = parseGlb(fixture().encode());
  expect(scene.hierarchy[1]).toMatchObject({ parent: 0, local: expect.arrayContaining([2, 3]) });
  expect(scene.hierarchy[1]?.world.slice(12)).toEqual([3, 4, 5, 1]);
  expect(scene.hierarchy[0]?.bounds).toMatchObject({ min: [3, 4, 5], max: [7, 7, 5] });
  expect(scene.unit).toBe("m");
});
it("resolves glTF bytes from data URIs or explicit companions only", () => {
  const { doc, bin, encode: glb } = fixture();
  const bytes = new Uint8Array(bin, 0, 78);
  const json = (uri: string) =>
    encode(JSON.stringify({ ...doc, buffers: [{ byteLength: 78, uri }] }));
  const embedded = parseGltf(
    json(`data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`),
  );
  expect(embedded.vertices).toEqual(parseGlb(glb()).vertices);
  expect(parseGltf(json("mesh.bin"), new Map([["mesh.bin", bytes]])).vertices).toEqual(
    embedded.vertices,
  );
  expect(() => parseGltf(json("mesh.bin"))).toThrow("授权");
  expect(() => parseGltf(json("https://example.invalid/a"))).toThrow();
  expect(() => parseGltf(new Uint8Array(MAX_JSON + 1))).toThrow();
});
const ascii = `solid 面
facet normal 0 0 1
outer loop
vertex 0 0 0
vertex 2e0 0 0
vertex 0 1 0
endloop
endfacet
endsolid 面`;
it("handles solid-prefixed binary STL and ASCII solids without assuming units", () => {
  const bytes = new Uint8Array(134);
  bytes.set(encode("solid mixed header"));
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 1, true);
  view.setFloat32(108, 2, true);
  view.setFloat32(124, 1, true);
  const binary = parseStl(bytes);
  const multi = parseStl(encode(`${ascii}\r\n${ascii}`));
  expect(multi.parts).toHaveLength(2);
  expect(multi.vertices.slice(0, 36)).toEqual(binary.vertices);
  expect(binary.unit).toBe("模型单位");
  expect(() => parseStl(bytes.slice(0, -1))).toThrow();
  expect(() => parseStl(encode(ascii.replace("endloop", "")))).toThrow();
  view.setFloat32(108, NaN, true);
  expect(() => parseStl(bytes)).toThrow();
});
const obj = `mtllib box.mtl
o bracket
v 0 0 0
v 2 0 0
v 2 3 0
v 0 3 0
g top
usemtl red
f -4 -3 -2 -1`;
it("triangulates OBJ groups and resolves authorized MTL colors without loading textures", () => {
  const data = encode(obj);
  const result = parseObj(
    data,
    new Map([["box.mtl", encode("newmtl red\nKd 1 0 0\nmap_Kd tex.png")]]),
  );
  expect(result).toMatchObject({ materials: 1, unit: "模型单位", triangles: 2, size: [2, 3, 0] });
  expect(result.hierarchy[1]).toMatchObject({ parent: 0, name: "top" });
  expect([...result.vertices.slice(6, 9)]).toEqual([1, 0, 0]);
  expect(result.warnings.join("")).toContain("纹理");
  expect(parseObj(data).warnings.join("")).toContain("缺少");
  expect(() => parseObj(encode(obj.replace("-4", "0")))).toThrow();
  expect(() => parseObj(encode(obj.replace("box.mtl", "../bad.mtl")))).toThrow();
  expect(() => parseMtl(encode("newmtl metal\nmap_Kd https://example.invalid/t.png"))).toThrow();
});

const xml = `<?xml version="1.0"?>
<model unit="inch" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources>
 <object id="1" name="叶片"><mesh><vertices>
 <vertex x="0" y="0" z="0"/><vertex x="2" y="0" z="0"/><vertex x="0" y="2" z="0"/>
 </vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>
 <object id="2"><components>
 <component objectid="1" transform="1 0 0 0 1 0 0 0 1 10 0 0" />
 <component objectid="1"/>
 </components></object>
 </resources><build><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 7"/></build>
</model>`;
it("reads only the 3MF model through the range reader and composes nested instances", async () => {
  const path = "3D/3dmodel.model";
  const zip = zipSync({ [path]: encode(xml) });
  const signal = new AbortController().signal;
  const source = { read: vi.fn(async () => zip.slice().buffer) };
  const readEntry = vi.fn(async (name: string) => unzipSync(zip)[name] as Uint8Array);
  const open = vi.fn(async () => ({ readEntry }));
  const scene = parse3mf(await read3mf(source, zip.length, signal, open));
  expect(open).toHaveBeenCalledWith(source, zip.length, signal);
  expect(readEntry).toHaveBeenCalledExactlyOnceWith(path, signal);
  expect(source.read).not.toHaveBeenCalled();
  expect(scene).toMatchObject({
    triangles: 2,
    nodes: 3,
    unit: "in",
    size: [12, 2, 0],
    center: [6, 1, 7],
  });
  expect(scene.hierarchy[1]?.name).toBe("叶片");
  expect(scene.parts[0]?.center).toEqual([11, 1, 7]);
  expect(parse3mf(encode(xml.replace('unit="inch"', ""))).unit).toBe("mm");
});
it.each([
  ["cycle", 'objectid="1"', 'objectid="2"'],
  ["invalid vertex", 'v3="2"', 'v3="3"'],
  ["markup", "<resources>", "<!DOCTYPE model><resources>"],
  ["bad transform", "10 0 0", "10 0 NaN"],
  ["bad unit", "inch", "yard"],
  ["foreign component", "<component ", '<component p:path="/other.model" '],
  ["malformed XML", "</mesh>", "</meshes>"],
])("rejects 3MF %s", (_, before, after) => {
  expect(() => parse3mf(encode(xml.replace(before, after)))).toThrow();
});

it("loads a JSON-only GLB whose geometry is embedded as a data URI", () => {
  const { doc, bin } = fixture();
  const data = Buffer.from(bin, 0, 78).toString("base64");
  const bytes = encode(
    JSON.stringify({
      ...doc,
      buffers: [{ byteLength: 78, uri: `data:application/octet-stream;base64,${data}` }],
    }),
  );
  const length = Math.ceil(bytes.length / 4) * 4;
  const glb = new Uint8Array(20 + length).fill(32);
  new Uint32Array(glb.buffer, 0, 5).set([0x46546c67, 2, glb.length, length, 0x4e4f534a]);
  glb.set(bytes, 20);
  expect(parseGlb(glb.buffer).triangles).toBe(1);
});
it("caps 3MF instances before allocating expanded vertex buffers", () => {
  const heavy = xml
    .replace(/<triangle .*?\/>/, (m) => m.repeat(401))
    .replace(/<item .*?\/>/, (m) => m.repeat(500));
  expect(() => parse3mf(encode(heavy))).toThrow();
});
