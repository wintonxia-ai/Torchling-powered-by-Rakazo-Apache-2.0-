import { crc32 } from "node:zlib";
import { cadExtension, createCadPreviewVectors } from "@rakazo/contracts/cad-preview";
import { expect, it } from "vitest";
import { fileMime, inspectContent } from "./content-inspector.js";

const inspect = (ext: string, input: Buffer | string) =>
  inspectContent(`fixture.${ext}`, Buffer.from(input));
it("never falls through to the plain text detector", () => {
  for (const ext of cadExtension.options) {
    expect(fileMime(`file.${ext}`)).toBeTruthy();
    for (const b of ["harmless text", Buffer.alloc(512)]) expect(() => inspect(ext, b)).toThrow();
  }
});
it("checks DXF pairing, numeric bounds and termination", () => {
  const { dxf } = createCadPreviewVectors();
  expect(inspect("DXF", dxf.replace("8\n0", "8\n图层")).ext).toBe("dxf");
  for (const bad of [
    `AutoCAD Binary DXF\0${dxf}`,
    dxf.replace("10\n0", "10\nNaN"),
    dxf.replace("8\n0", "2000\n0"),
    dxf.replace("ENDSEC\n0\n", ""),
    `${dxf}0\nEOF`,
  ])
    expect(() => inspect("dxf", bad)).toThrow();
});
it("admits only known DWG versions with binary header evidence", () => {
  const b = Buffer.alloc(128);
  b.write("AC1032");
  b[11] = 1;
  expect(inspect("dwg", b).ext).toBe("dwg");
  b.write("AC1099");
  expect(() => inspect("dwg", b)).toThrow();
});
it("separates exact schemas and checks data records", () => {
  const file = (schema: string, name: string) =>
    "ISO-10303-21;\nHEADER;FILE_SCHEMA(('" +
    schema +
    "'));ENDSEC;DATA;#1=" +
    name +
    "('a;b');ENDSEC;END-ISO-10303-21;";
  const step = file("AUTOMOTIVE_DESIGN", "PRODUCT"),
    ifc = file("IFC4", "IFCPROJECT");
  for (const ext of ["step", "stp"]) {
    expect(inspect(ext, step).ext).toBe(ext);
    expect(() => inspect(ext, ifc)).toThrow();
  }
  for (const schema of ["IFC2X3", "IFC4"])
    expect(inspect("ifc", file(schema, "IFCWALL")).ext).toBe("ifc");
  for (const bad of [
    step,
    ifc.replace("IFC4", "IFC4X3"),
    ifc.replace("a;b", "https://x"),
    ifc.slice(0, -2),
    ifc.replace("#1", "x"),
    ifc.replace("IFCPROJECT", "IFCEXTERNALREFERENCE"),
  ])
    expect(() => inspect("ifc", bad)).toThrow();
});
it("requires IGES section numbers, parameter references and counts", () => {
  const row = (v: string, s: string, n = 1) => v.padEnd(72) + s + String(n).padStart(7);
  const data = [
    row("start", "S"),
    row(",,;", "G"),
    row("     110       1", "D"),
    row(`${"     110".padEnd(24)}       1`, "D", 2),
    row(`${"110,0,0,0,1,1,1;".padEnd(64)}       1`, "P"),
    row("S      1G      1D      2P      1", "T"),
  ].join("\n");
  for (const ext of ["igs", "iges"]) {
    expect(inspect(ext, data).ext).toBe(ext);
    expect(() => inspect(ext, data.replace("D      2P", "D      1P"))).toThrow();
  }
});
it("checks mail header fields, folding and lengths", () => {
  const h = "From: t@test.invalid\r\nSubject: 工作\r\n test\r\n\r\nbody";
  expect(inspect("eml", h).ext).toBe("eml");
  for (const bad of [
    "Subject: x\n\nbody",
    h.replace("工作", "x".repeat(999)),
    h.replace("From:", "X:"),
    h.replace("body", "\0"),
  ])
    expect(() => inspect("eml", bad)).toThrow();
});
it("bounds offsets and authenticates archive header checksums without extracting", () => {
  const seven = Buffer.alloc(33);
  seven.write("377abcaf271c0004", "hex");
  seven[20] = 1;
  seven.writeUInt32LE(crc32(seven.subarray(12, 32)), 8);
  const four = Buffer.alloc(20);
  four.write("526172211a0700", "hex");
  four[9] = 0x73;
  four[12] = 13;
  four.writeUInt16LE(crc32(four.subarray(9)) & 65535, 7);
  const five = Buffer.from("526172211a0701000000000003010000", "hex");
  five.writeUInt32LE(crc32(five.subarray(12)), 8);
  for (const [ext, b] of [
    ["7z", seven],
    ["rar", four],
    ["rar", five],
  ] as const) {
    expect(inspect(ext, b).ext).toBe(ext);
    expect(() => inspect(ext, b.subarray(0, -1))).toThrow();
    const bad = Buffer.from(b);
    bad[8] = bad[8]! ^ 1;
    expect(() => inspect(ext, bad)).toThrow();
  }
  five[15] = 1;
  five.writeUInt32LE(crc32(five.subarray(12)), 8);
  expect(() => inspect("rar", five)).toThrow();
});

function compound(msg: boolean) {
  const b = Buffer.alloc(512 * 5);
  b.write("d0cf11e0a1b11ae1", "hex");
  b.writeUInt16LE(3, 26);
  b.writeUInt16LE(65534, 28);
  b[30] = 9;
  b[32] = 6;
  const end = 0xfffffffe;
  b.writeUInt32LE(1, 44);
  b.writeUInt32LE(1, 48);
  b.writeUInt32LE(4096, 56);
  b.writeUInt32LE(2, 60);
  b.writeUInt32LE(1, 64);
  b.writeUInt32LE(end, 68);
  b.fill(255, 80, 1024);
  b.writeUInt32LE(0xfffffffd, 512);
  for (const p of [516, 520, 524, 1536, 1540]) b.writeUInt32LE(end, p);
  function entry(n: number, name: string, type: number, child: number, start = 0, len = 0) {
    const p = 1024 + 128 * n;
    b.write(name, p, "utf16le");
    b[p + 64] = (name.length + 1) * 2;
    b[p + 66] = type;
    b.fill(255, p + 68, p + 80);
    if (child) b.writeUInt32LE(child, p + 76);
    b.writeUInt32LE(start, p + 116);
    b.writeUInt32LE(len, p + 120);
  }
  entry(0, "Root Entry", 5, 1, 3, 128);
  if (msg) {
    entry(1, "__properties_version1.0", 2, 0, 0, 48);
    b.writeUInt32LE(2, 1152 + 72);
    entry(2, "__substg1.0_0037001F", 2, 0, 1, 2);
    b.writeUInt32LE(0x0037001f, 2048 + 32);
    b.writeUInt32LE(4, 2048 + 40);
    b[2112] = 65;
  } else {
    entry(1, "   114", 1, 2);
    entry(2, "Props14", 2, 0, 0, 8);
    b[2048] = 1;
  }
  return b;
}
it("walks real CFB directory, FAT and mini FAT chains for distinct MSG and Project evidence", () => {
  for (const msg of [true, false]) {
    const ext = msg ? "msg" : "mpp",
      b = compound(msg);
    expect(inspect(ext, b).ext).toBe(ext);
    expect(() => inspect(msg ? "mpp" : "msg", b)).toThrow();
    for (const [offset, value] of [
      [516, 1],
      [1536, 0],
      [1152 + 68, 1],
      [1024 + 116, 400],
    ] as const) {
      const broken = Buffer.from(b);
      broken.writeUInt32LE(value, offset);
      expect(() => inspect(ext, broken)).toThrow();
    }
  }
});
