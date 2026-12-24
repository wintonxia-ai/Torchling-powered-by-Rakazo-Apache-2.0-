import { createHash } from "node:crypto";
import { crc32, inflateSync } from "node:zlib";
import type { CadDiagnosticCode, CadPartKind, CadView } from "@rakazo/contracts/cad-preview";
import {
  cadBom,
  cadManifest,
  cadPart,
  cadPartKind,
  cadViewAxes,
} from "@rakazo/contracts/cad-preview";
import { z } from "zod";

const MiB = 2 ** 20;
export const cadDigest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const text = (b: Buffer) => new TextDecoder("utf8", { fatal: true }).decode(b);
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error("invalid_output");
}

// Two-line group/value records. Only local, bounded block expansion is permitted.
export function validateDxf(b: Buffer) {
  valid(b.length > 0 && b.length <= 15 * MiB && !b.includes(0));
  const header = b.subarray(0, 65536).toString("latin1");
  const encoding = header.match(/\$DWGCODEPAGE\s+3\s+([^\s]+)/i)?.[1]?.toUpperCase();
  let s: string;
  try {
    s = text(b);
  } catch {
    valid(encoding === "ANSI_936" || encoding === "GB18030");
    s = new TextDecoder("gb18030", { fatal: true }).decode(b);
  }
  valid(!/(?:[a-z][\w+.-]{0,20}:\/\/|file:|javascript:|data:|\\\\|<script\b)/i.test(s));
  const blocks = new Map<string, string[]>(),
    root: string[] = [];
  let section = "",
    entity = "",
    sectionName = false,
    eof = false,
    entities = false,
    block: string[] | undefined;
  let direct = 0;
  const costs = new Map<string[], number>();
  let count = 0,
    records = 0,
    at = 0;
  function line() {
    const end = s.indexOf("\n", at),
      next = end < 0 ? s.length : end;
    valid(next - at <= 16384 && at < s.length);
    const value = s.slice(at, next).trim();
    at = next + 1;
    return value;
  }
  while (at < s.length) {
    const key = line();
    valid(!eof && /^\d{1,4}$/.test(key) && ++records <= 2000000);
    const code = Number(key),
      v = line();
    valid(code <= 1071);
    if (sectionName) {
      valid(
        code === 2 && /^(HEADER|TABLES|CLASSES|BLOCKS|ENTITIES|OBJECTS|THUMBNAILIMAGE)$/.test(v),
      );
      section = v;
      sectionName = false;
      if (v === "ENTITIES") {
        valid(!entities);
        entities = true;
      }
      continue;
    }
    if (code === 999) continue;
    if (code === 0) {
      valid(!/^(?:OLE|IMAGE|PDF|DWF|DGN|XREF|UNDERLAY|ACAD_PROXY|VBA)/i.test(v));
      if (v === "SECTION") {
        valid(!section);
        sectionName = true;
      } else if (v === "ENDSEC") {
        valid(section && !block);
        section = "";
      } else if (v === "EOF") {
        valid(!section && entities);
        eof = true;
      } else {
        valid(section);
        if (section === "ENTITIES" || section === "BLOCKS") {
          valid(++count <= 200000);
          if (section === "ENTITIES") direct++;
          if (block) costs.set(block, (costs.get(block) ?? 0) + 1);
          if (v === "BLOCK") {
            valid(section === "BLOCKS" && !block);
            block = [];
          }
          if (v === "ENDBLK") {
            valid(block);
            block = undefined;
          }
        }
      }
      entity = v;
    } else {
      valid(section);
      if (entity === "BLOCK" && code === 2 && block) {
        valid(v && !blocks.has(v));
        blocks.set(v, block);
      }
      if (entity === "BLOCK" && code === 70) valid(Number.isInteger(+v) && !(+v & 12));
      if (entity === "INSERT" && code === 2) (block ?? root).push(v);
      if (entity === "INSERT" && (code === 70 || code === 71)) valid(+v === 1);
      if (code >= 10 && code <= 59) valid(v && Number.isFinite(+v) && Math.abs(+v) <= 1e15);
    }
  }
  valid(eof && direct > 0 && entity === "EOF");
  let expansions = direct;
  function walk(names: string[], depth: number) {
    valid(depth <= 16);
    for (const n of names) {
      const child = blocks.get(n);
      valid(child);
      expansions += Math.max(1, costs.get(child) ?? 0);
      valid(expansions <= 200000);
      walk(child, depth + 1);
    }
  }
  walk(root, 0);
}

// Deliberately narrow producer dialect. No nested resources, transforms, extensions or instancing.
const vec = z.tuple([z.number(), z.number(), z.number()]);
const gltf = z.strictObject({
  asset: z.strictObject({
    version: z.literal("2.0"),
    extras: z.strictObject({
      up: z.literal("Z"),
      unit: z.literal("m"),
      sourceToMetres: z.number().positive(),
      tolerance: z.number().nonnegative(),
      ratio: z.number().positive().max(1),
    }),
  }),
  scene: z.literal(0),
  scenes: z.tuple([z.strictObject({ nodes: z.tuple([z.literal(0)]) })]),
  nodes: z.tuple([z.strictObject({ mesh: z.literal(0) })]),
  meshes: z.tuple([
    z.strictObject({
      primitives: z.tuple([
        z.strictObject({
          attributes: z.strictObject({ POSITION: z.literal(0) }),
          mode: z.literal(4),
        }),
      ]),
    }),
  ]),
  buffers: z.tuple([z.strictObject({ byteLength: z.int().positive() })]),
  bufferViews: z.tuple([z.strictObject({ buffer: z.literal(0), byteLength: z.int().positive() })]),
  accessors: z.tuple([
    z.strictObject({
      bufferView: z.literal(0),
      componentType: z.literal(5126),
      count: z.int().positive().max(1200000),
      type: z.literal("VEC3"),
      min: vec,
      max: vec,
    }),
  ]),
});
export function validateGlb(b: Buffer) {
  valid(
    b.length <= 32 * MiB &&
      b.length >= 28 &&
      b.readUInt32LE() === 0x46546c67 &&
      b.readUInt32LE(4) === 2 &&
      b.readUInt32LE(8) === b.length,
  );
  const len = b.readUInt32LE(12),
    start = 28 + len;
  valid(
    len % 4 === 0 &&
      len <= 4 * MiB &&
      start < b.length &&
      b.readUInt32LE(16) === 0x4e4f534a &&
      b.readUInt32LE(start - 4) === 0x004e4942,
  );
  const g = gltf.parse(JSON.parse(text(b.subarray(20, start - 8)))),
    a = g.accessors[0],
    n = b.length - start;
  valid(
    a.count % 3 === 0 &&
      a.count * 12 === n &&
      g.buffers[0].byteLength === n &&
      g.bufferViews[0].byteLength === n &&
      b.readUInt32LE(start - 8) === n,
  );
  for (const i of [0, 1, 2] as const) {
    let lo = Infinity,
      hi = -Infinity;
    for (let j = start + i * 4; j < b.length; j += 12) {
      const x = b.readFloatLE(j);
      valid(Number.isFinite(x) && Math.abs(x) <= 1e9);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    valid(lo === Math.fround(a.min[i]) && hi === Math.fround(a.max[i]));
  }
  valid(a.min.some((x, i) => x !== a.max[i]));
}

// Producer uses RGB8, no interlace, filter 0 and a single view tag and IDAT.
export function validateCadPng(b: Buffer, view: CadView) {
  valid(b.length <= 4 * MiB && b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a");
  let p = 8;
  function chunk(name: string) {
    const len = b.readUInt32BE(p),
      end = p + 8 + len;
    valid(
      end + 4 <= b.length &&
        b.toString("latin1", p + 4, p + 8) === name &&
        crc32(b.subarray(p + 4, end)) === b.readUInt32BE(end),
    );
    const body = b.subarray(p + 8, end);
    p = end + 4;
    return body;
  }
  const h = chunk("IHDR");
  valid(h.length === 13 && h.subarray(8).toString("hex") === "0802000000");
  const w = h.readUInt32BE(),
    height = h.readUInt32BE(4);
  valid(w > 0 && height > 0 && w <= 1600 && height <= 1600);
  valid(text(chunk("tEXt")) === `axes\0${cadViewAxes[view].join(",")}`);
  const stride = w * 3 + 1,
    size = stride * height,
    compressed = chunk("IDAT");
  const result = inflateSync(compressed, { maxOutputLength: size, info: true }) as unknown as {
    buffer: Buffer;
    engine: { bytesWritten: number };
  };
  const raw = result.buffer;
  valid(
    result.engine.bytesWritten === compressed.length &&
      raw.length === size &&
      chunk("IEND").length === 0 &&
      p === b.length,
  );
  let varied = false;
  for (let i = 0; i < size; i += stride) {
    valid(raw[i] === 0);
    for (let j = i + 1; j < i + stride; j += 3)
      if (raw.readUIntBE(j, 3) !== raw.readUIntBE(1, 3)) varied = true;
  }
  valid(varied);
}
export function checkCadOutput(
  frames: ReadonlyMap<CadPartKind, Buffer>,
  revisionId: string,
  generation: string,
  intent: "dxf" | "model",
  warnings: readonly CadDiagnosticCode[] = [],
) {
  const digests: Partial<Record<CadPartKind, string>> = {};
  const parts = Array.from(frames, ([kind, b]) => {
    const mime =
      kind === "glb"
        ? "model/gltf-binary"
        : kind === "bom"
          ? "application/json"
          : kind === "dxf"
            ? "image/vnd.dxf"
            : "image/png";
    const part = cadPart.parse({ kind, mime, size: b.length });
    valid((intent === "dxf") === (kind === "dxf"));
    if (kind === "glb") validateGlb(b);
    else if (kind === "bom") {
      const bom = cadBom.parse(JSON.parse(text(b)));
      valid(bom.sourceRevisionId === revisionId && bom.rows.length > 0);
      const parents = new Map(bom.rows.map((r) => [r.partId, r.parentId]));
      valid(parents.size === bom.rows.length);
      for (const row of bom.rows) {
        let depth = 0;
        for (let p = row.parentId; p !== null; p = parents.get(p) ?? null)
          valid(++depth <= 32 && parents.has(p));
      }
    } else if (kind === "dxf") validateDxf(b);
    else {
      valid(kind !== "thumb");
      validateCadPng(b, kind);
    }
    digests[kind] = cadDigest(b);
    return part;
  });
  return { manifest: cadManifest.parse({ parts, generation, warnings }), digests };
}
export async function parseCadFrames(stream: AsyncIterable<Uint8Array>, allowEmpty = false) {
  const frames = new Map<CadPartKind, Buffer>();
  let header = "",
    body: Buffer | undefined,
    offset = 0,
    total = 0,
    digest = "",
    kind: CadPartKind = "glb";
  for await (const data of stream) {
    let i = 0;
    while (i < data.length) {
      if (!body) {
        const byte = data[i++] as number;
        valid(header.length <= 100);
        if (byte !== 10) {
          header += String.fromCharCode(byte);
          continue;
        }
        const m = /^CAD1 ([a-z]+) ([1-9]\d{0,7}) ([a-f0-9]{64})$/.exec(header);
        valid(m);
        kind = cadPartKind.parse(m[1]);
        const len = Number(m[2]);
        total += len;
        valid(
          !frames.has(kind) &&
            total <= 64 * MiB &&
            len <= (kind === "glb" ? 32 : kind === "dxf" ? 15 : kind === "bom" ? 2 : 4) * MiB,
        );
        digest = String(m[3]);
        body = Buffer.allocUnsafe(len);
        offset = 0;
        header = "";
      } else {
        const n = Math.min(data.length - i, body.length - offset);
        body.set(data.subarray(i, i + n), offset);
        offset += n;
        i += n;
        if (offset === body.length) {
          valid(cadDigest(body) === digest);
          frames.set(kind, body);
          body = undefined;
        }
      }
    }
  }
  valid(!body && !header && (allowEmpty || frames.size > 0));
  return frames;
}
