import { zipSync } from "fflate";
import { expect, it } from "vitest";
import { fileMime, inspectContent } from "./content-inspector.js";

function archive(files: Record<string, string>) {
  return Buffer.from(
    zipSync(
      Object.fromEntries(Object.entries(files).map(([name, text]) => [name, Buffer.from(text)])),
    ),
  );
}
it("requires the correct OFD and XMind root rather than an OOXML marker", () => {
  const ofd = archive({
    "OFD.xml":
      '<ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016"><ofd:DocBody><ofd:DocRoot>Doc_0/Document.xml</ofd:DocRoot></ofd:DocBody></ofd:OFD>',
    "Doc_0/Document.xml": "<Document/>",
  });
  expect(inspectContent("报销单.OFD", ofd).mime).toBe("application/ofd");
  expect(() => inspectContent("a.xmind", ofd)).toThrow();
  for (const file of [
    archive({ "content.json": '[{"rootTopic":{"title":"中文"}}]' }),
    archive({ "content.xml": "<xmap-content><sheet><topic/></sheet></xmap-content>" }),
  ])
    expect(inspectContent("脑图.xmind", file).mime).toBe("application/vnd.xmind.workbook");
  expect(() => inspectContent("a.ofd", archive({ "OFD.xml": "<wrong/>" }))).toThrow();
  expect(() => inspectContent("a.xmind", archive({ "content.json": "{}" }))).toThrow();
  expect(() => inspectContent("a.ofd", archive({ "OFD.xml": "<!DOCTYPE OFD><OFD/>" }))).toThrow();
});
it("checks real 3MF package members and routes all model types through the model inspector", () => {
  const model =
    '<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>';
  const bytes = archive({
    "[Content_Types].xml":
      '<Types><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    "_rels/.rels":
      '<Relationships><Relationship Target="/3D/3dmodel.model" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel" Id="r1"/></Relationships>',
    "3D/3dmodel.model": model,
  });
  expect(inspectContent("a.3mf", bytes).mime).toBe("model/3mf");
  expect(() => inspectContent("b.3mf", archive({ "3D/a.model": model }))).toThrow();
  for (const ext of ["glb", "gltf", "mtl", "obj", "stl", "3mf"]) {
    expect(fileMime(`a.${ext}`)).toMatch(/^model\//);
    expect(() => inspectContent(`a.${ext}`, Buffer.from("wrong"))).toThrow();
  }
});
it("decodes GBK and BOM only for CSV and checks decoded content", () => {
  const csv = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 44, 49]);
  expect(inspectContent("数据.csv", csv).mime).toBe("text/csv; charset=gb18030");
  expect(inspectContent("数据.csv", Buffer.from("\uFEFF甲,乙", "utf16le")).mime).toContain(
    "utf-16le",
  );
  expect(() => inspectContent("数据.txt", csv)).toThrow();
  for (const b of [
    Buffer.from([0xff]),
    Buffer.from('a,"broken'),
    Buffer.from("\uFEFF<script/>", "utf16le"),
    Buffer.from([0xef, 0xbb, 0xbf, 0xd6, 0xd0]),
  ])
    expect(() => inspectContent("a.csv", b)).toThrow();
});
it("keeps original SVG outside image routes, verifies roots, and blocks DTDs", () => {
  expect(
    inspectContent("a.svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'))
      .mime,
  ).not.toMatch(/^image\//);
  expect(
    inspectContent(
      "a.drawio",
      Buffer.from("<mxfile><diagram><mxGraphModel><root/></mxGraphModel></diagram></mxfile>"),
    ).ext,
  ).toBe("drawio");
  for (const ext of ["svg", "drawio"]) {
    for (const input of [
      "<!DOCTYPE svg><svg/>",
      "<html><svg/></html>",
      "<svg><!ENTITY x 'x'></svg>",
      "not xml",
    ]) {
      expect(() => inspectContent(`a.${ext}`, Buffer.from(input))).toThrow();
    }
  }
});
it("requires complete image containers and checks TIFF allocation bounds", () => {
  const tiff = Buffer.from(
    "49492a0008000000040000010300010000000100000001010300010000000100000011010400010000003e0000001701040001000000010000000000000080",
    "hex",
  );
  expect(inspectContent("a.tif", tiff).mime).toBe("image/tiff");
  tiff[19] = 255;
  expect(() => inspectContent("a.tiff", tiff)).toThrow();
  const heic = Buffer.from(
    "000000186674797068656963000000006d69663168656963000000306d6574610000000000000024697072700000001c6970636f0000001469737065000000000000000200000001000000096d64617401",
    "hex",
  );
  expect(inspectContent("a.heic", heic).mime).toBe("image/heic");
  expect(() => inspectContent("a.heic", heic.subarray(0, 24))).toThrow();
  expect(() =>
    inspectContent(
      "a.heic",
      Buffer.from("000000186674797061766966000000006d69663161766966", "hex"),
    ),
  ).toThrow();
});
it("rejects link entries, duplicate keys, invalid CRC, ZIP64 and compression bombs", () => {
  const file = archive({ "a.txt": "abc" }),
    pos = file.readUInt32LE(file.length - 6);
  for (const [offset, value] of [
    [pos + 38, 0xa0000000],
    [pos + 16, 1],
    [pos + 42, 0xffffffff],
    [pos + 24, 40000],
  ] as const) {
    const altered = Buffer.from(file);
    altered.writeUInt32LE(value, offset);
    expect(() => inspectContent("a.zip", altered)).toThrow();
  }
  expect(() => inspectContent("a.zip", archive({ É: "a", "e\u0301": "b" }))).toThrow();
  expect(() => inspectContent("a.zip", archive({ "a.txt": "a".repeat(60000) }))).toThrow();
});

it("recognizes the Visio OPC graph only, with safe relationships", () => {
  const files = {
    "[Content_Types].xml":
      '<Types><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/></Types>',
    "_rels/.rels":
      '<Relationships><Relationship Type="http://schemas.microsoft.com/visio/2010/relationships/document" Target="visio/document.xml" Id="r1"/></Relationships>',
    "visio/document.xml": "<VisioDocument/>",
    "visio/pages/pages.xml": "<Pages><Page ID='1'/></Pages>",
  };
  expect(inspectContent("a.vsdx", archive(files)).mime).toContain("visio");
  const cases: Record<string, string>[] = [
    { "visio/document.xml": "<Other/>" },
    { "visio/document.xml": "<!DOCTYPE foo><VisioDocument/>" },
    { "visio/embeddings/x.bin": "ole" },
    {
      "visio/pages/_rels/page1.xml.rels":
        '<Relationships><Relationship Target="https://outside.invalid/" /></Relationships>',
    },
    {
      "visio/_rels/document.xml.rels":
        '<Relationships><Relationship Target="&#x2f;/outside.invalid" /></Relationships>',
    },
    { "visio/vbaProject.bin": "x" },
  ];
  for (const changes of cases)
    expect(() => inspectContent("a.vsdx", archive({ ...files, ...changes }))).toThrow();
});
