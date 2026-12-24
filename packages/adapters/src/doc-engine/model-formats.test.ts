import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { inspectModel, modelMimes } from "./model-formats.js";

const json = Buffer.from('{"asset":{"version":"2.0"}} ');
function glb(data = json, bin?: Buffer) {
  const header = Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(data.length, 12);
  header.write("JSON", 16);
  const bytes = Buffer.concat([header, data, ...(bin ? [bin] : [])]);
  bytes.writeUInt32LE(bytes.length, 8);
  return bytes;
}
function reject(ext: string, bytes: Uint8Array) {
  expect(() => inspectModel(ext, bytes)).toThrow(
    expect.objectContaining({ status: 415, code: "MAGIC_MISMATCH" }),
  );
}
it("offers only model MIME types and accepts the existing JSON-only and BIN GLB fixtures", () => {
  expect([...modelMimes].sort()).toEqual([
    "model/3mf",
    "model/gltf+json",
    "model/gltf-binary",
    "model/mtl",
    "model/obj",
    "model/stl",
  ]);
  inspectModel(".GLB", glb());
  const data = Buffer.from('{"asset":{"version":"2.0"},"buffers":[{"byteLength":4}]}');
  const bin = Buffer.from("0400000042494e0001020304", "hex");
  inspectModel("glb", glb(data, bin));
  reject("glb", glb(data, bin.subarray(0, -1)));
  reject("glb", glb(data, Buffer.concat([bin, bin])));
  const bad = glb();
  bad.writeUInt32LE(1, 4);
  reject("glb", bad);
});
it("checks glTF accessors, instances and source limits", () => {
  const doc = {
    asset: { version: "2.0" },
    buffers: [
      {
        byteLength: 36,
        uri: `data:application/octet-stream;base64,${Buffer.alloc(36).toString("base64")}`,
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, count: 3, type: "VEC3", componentType: 5126 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  };
  const bytes = (patch: object) => Buffer.from(JSON.stringify({ ...doc, ...patch }));
  inspectModel("gltf", bytes({}));
  reject("gltf", bytes({ nodes: [{ mesh: 0, rotation: [0, 0, 0, 0] }] }));
  reject("gltf", bytes({ nodes: [{ children: [0] }] }));
  reject("gltf", bytes({ bufferViews: [{ buffer: 0, byteLength: 37 }] }));
  reject("gltf", bytes({ images: [{ uri: "https://example.invalid/image" }] }));
  reject("gltf", bytes({ buffers: [{ uri: "../bad.bin", byteLength: 36 }] }));
  const oversized = Buffer.alloc(4 * 1024 * 1024 + 4, 32);
  json.copy(oversized);
  reject("gltf", oversized);
  reject("glb", glb(oversized));
  expect(() => inspectModel("obj", new Uint8Array(32 * 1024 * 1024 + 1))).toThrow(
    expect.objectContaining({ status: 413 }),
  );
});
it("checks the STL record length and rejects non-finite coordinates", () => {
  const bin = Buffer.alloc(134);
  bin.write("solid");
  bin.writeUInt32LE(1, 80);
  bin.writeFloatLE(1, 108);
  bin.writeFloatLE(1, 124);
  inspectModel("stl", bin);
  reject("stl", bin.subarray(0, -1));
  bin.writeFloatLE(Infinity, 96);
  reject("stl", bin);
  const ascii = Buffer.from(
    "solid\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid",
  );
  inspectModel("stl", ascii);
  reject("stl", ascii.subarray(0, -9));
});
it("validates referenced Wavefront indices, record types and material paths", () => {
  const obj = "mtllib paint.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl gold\nf -3 -2 -1";
  const mtl = "newmtl gold\nKd 1 0.8 0.1\nmap_Kd colors/gold.png";
  inspectModel("obj", Buffer.from(obj));
  inspectModel("mtl", Buffer.from(mtl));
  reject("obj", Buffer.from(obj.replace("-1", "4")));
  reject("obj", Buffer.from(obj.replace("paint.mtl", "C:\\sample.mtl")));
  reject("obj", Buffer.from(`${obj}\ncall external.obj`));
  reject("mtl", Buffer.from(mtl.replace("colors", "..")));
  reject("mtl", Buffer.from(mtl.replace("colors", "https://example.invalid")));
  reject("mtl", Buffer.from("Kd 0 1 0"));
  reject("obj", Buffer.from("<script/>"));
});

const xml = `<model unit="millimeter"><resources><object id="1"><mesh><vertices>
<vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/>
</vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>
<object id="2"><components><component objectid="1"/></components></object></resources>
<build><item objectid="2"/></build></model>`;
const rels =
  '<Relationships><Relationship Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Id="r1"/></Relationships>';
function archive(source = xml, extra: Record<string, Uint8Array> = {}, level: 0 | 6 = 6) {
  return zipSync(
    {
      "[Content_Types].xml": Buffer.from(
        '<Types><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
      ),
      "_rels/.rels": Buffer.from(rels),
      "3D/3dmodel.model": Buffer.from(source),
      ...extra,
    },
    { level },
  );
}
it("checks 3MF stored and deflated packages, relationships, path collisions and CRC", () => {
  inspectModel("3mf", archive());
  const raw = Buffer.from(archive(xml, {}, 0));
  inspectModel("3mf", raw);
  raw[raw.indexOf("millimeter")] = 65;
  reject("3mf", raw);
  reject("3mf", archive(xml, { "../thumb.png": Buffer.of(0) }));
  reject("3mf", archive(xml, { "3d/3DMODEL.model": Buffer.from(xml) }));
  reject(
    "3mf",
    archive(xml, { "_rels/.rels": Buffer.from(rels.replace("/3D/", "https://example.invalid/")) }),
  );
  reject("3mf", archive(xml, { "large.bin": Buffer.alloc(100000) }));
  reject("3mf", archive().subarray(0, -1));
});
it.each([
  ["DTD", `<!DOCTYPE model>${xml}`],
  ["invalid index", xml.replace('v1="0"', 'v1="3"')],
  ["cycle", xml.replace('objectid="1"', 'objectid="2"')],
  ["missing build object", xml.replace('objectid="2"', 'objectid="3"')],
  ["invalid XML", xml.replace("</mesh>", "")],
])("rejects 3MF %s", (_, source) => reject("3mf", archive(source)));
it("bounds the sum across reused instances before geometry allocation", () => {
  const copies = '<item objectid="2"/>'.repeat(1000);
  const triangles = '<triangle v1="0" v2="1" v3="2"/>'.repeat(401);
  const source = xml.replace('<item objectid="2"/>', copies).replace(/<triangle .*?\/>/, triangles);
  reject("3mf", archive(source, {}, 0));
});
