import { isUtf8 } from "node:buffer";
import { crc32 } from "node:zlib";
import type { CadExtension } from "@rakazo/contracts/cad-preview";
import { DocError, requireDoc } from "@rakazo/db/doc-engine";
import { check } from "./preview-formats.js";

const MiB = 1024 * 1024;
function* lines(b: Buffer, limit: number) {
  for (let pos = 0; pos < b.length; ) {
    let end = b.indexOf(10, pos);
    if (end < 0) end = b.length;
    check(end - pos <= limit);
    const line = b.toString("latin1", pos, end - (b[end - 1] === 13 ? 1 : 0));
    check(!/[\p{Cc}]/u.test(line.replaceAll("\t", "").replace(/[\x80-\x9f]/g, " ")));
    yield line;
    pos = end + 1;
  }
}

function dxf(b: Buffer) {
  requireDoc(b.length <= 15 * MiB, "SIZE_EXCEEDED", 413);
  const utf = isUtf8(b);
  if (!utf) {
    check(
      /\$DWGCODEPAGE\r?\n\s*3\r?\n(?:ANSI_936|GB18030)\r?\n/.test(b.toString("latin1", 0, 65536)),
    );
    new TextDecoder("gb18030", { fatal: true }).decode(b);
  }
  let section = "",
    entities = false,
    done = false,
    count = 0,
    code: number | undefined;
  for (const line of lines(b.subarray(b.toString("hex", 0, 3) === "efbbbf" ? 3 : 0), 16384)) {
    const s = line.trim();
    if (done) {
      check(!s);
      continue;
    }
    if (code === undefined) {
      check(/^\d{1,4}$/.test(s) && Number(s) <= 1071);
      code = Number(s);
      continue;
    }
    const group = code;
    code = undefined;
    if (group === 999) continue;
    if (section === "?") {
      check(
        group === 2 && /^(HEADER|CLASSES|TABLES|BLOCKS|ENTITIES|OBJECTS|THUMBNAILIMAGE)$/.test(s),
      );
      if (s === "ENTITIES") {
        check(!entities);
        entities = true;
      }
      section = s;
    } else if (group === 0) {
      if (s === "SECTION") {
        check(!section);
        section = "?";
      } else if (s === "ENDSEC") {
        check(section);
        section = "";
      } else if (s === "EOF") {
        check(!section && entities);
        done = true;
      } else {
        check(section && /^[A-Z0-9_$.-]{1,128}$/i.test(s) && !/^OLE(?:2FRAME|FRAME)$/i.test(s));
        if (section === "ENTITIES" || section === "BLOCKS") check(++count <= 200000);
      }
    } else {
      check(section);
      if (
        (group >= 10 && group <= 99) ||
        (group >= 110 && group <= 149) ||
        (group >= 210 && group <= 239) ||
        (group >= 1010 && group <= 1059)
      ) {
        check(
          /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) && Number.isFinite(Number(s)),
        );
      }
    }
  }
  check(done && count && code === undefined);
}

const schemas = new Set([
  "CONFIG_CONTROL_DESIGN",
  "AUTOMOTIVE_DESIGN",
  "AUTOMOTIVE_DESIGN_CC2",
  "AP203_CONFIGURATION_CONTROLLED_3D_DESIGN_OF_MECHANICAL_PARTS_AND_ASSEMBLIES_MIM_LF",
  "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF",
  "AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF_1",
]);
function exchange(b: Buffer, ifc: boolean) {
  check(isUtf8(b));
  // Tokenize sections outside strings/comments. Never split the whole model into tokens.
  let pos = 0,
    quote = false,
    depth = 0,
    stage = 0,
    records = 0;
  for (let i = 0; i < b.length; i++) {
    const c = b[i]!;
    check(c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127));
    check(i - pos <= MiB);
    if (c === 39) {
      quote = !quote;
      continue;
    }
    if (quote) continue;
    if (c === 47 && b[i + 1] === 42) {
      i = b.indexOf("*/", i + 2);
      check(i >= 0 && i - pos <= MiB);
      i++;
      continue;
    }
    if (c === 40) check(++depth <= 128);
    if (c === 41) check(--depth >= 0);
    if (c !== 59) continue;
    check(!depth);
    const s = b.toString("utf8", pos, i).trim();
    pos = i + 1;
    check(!s.includes("/*") || /^\/\*[^*]*\*\/\s*#/.test(s));
    if (stage === 0) check(s === "ISO-10303-21");
    else if (stage === 1) check(s === "HEADER");
    else if (stage === 2) {
      if (/^FILE_(?:DESCRIPTION|NAME)\s*\([\s\S]*\)$/.test(s)) continue;
      const schema = /^FILE_SCHEMA\s*\(\s*\(\s*'([A-Z0-9_]+)(\s*\{[0-9 ]+\})?'\s*\)\s*\)$/.exec(s);
      check(
        schema &&
          (ifc ? !schema[2] && ["IFC2X3", "IFC4"].includes(schema[1]!) : schemas.has(schema[1]!)),
      );
    } else if (stage === 3) check(s === "ENDSEC");
    else if (stage === 4) check(s === "DATA");
    else if (stage === 5 && s !== "ENDSEC") {
      const entity = /^(?:\/\*[^*]*\*\/\s*)?#\d{1,10}\s*=\s*([A-Z][A-Z0-9_]*)?\s*\([\s\S]*\)$/.exec(
        s,
      );
      check(entity && ++records <= 2000000);
      if (ifc)
        check(
          entity[1]?.startsWith("IFC") &&
            !/IFC(?:EXTERNAL|DOCUMENTREFERENCE|DOCUMENTINFORMATION|LIBRARYREFERENCE|IMAGETEXTURE)|(?:https?|file|ftp|data):|\\\\|\/\//i.test(
              s,
            ),
        );
      else check(!entity[1]?.startsWith("IFC"));
      continue;
    } else if (stage === 5) check(records);
    else check(stage === 6 && s === "END-ISO-10303-21");
    stage++;
  }
  check(
    stage === 7 && !quote && !depth && b.length - pos < 1024 && !b.toString("utf8", pos).trim(),
  );
}

function iges(b: Buffer) {
  const counts = [0, 0, 0, 0, 0],
    parameters: number[] = [],
    ends: number[] = [];
  let last = 0,
    total = 0;
  const num = (s: string) => {
    check(/^ *[0-9]+$/.test(s));
    return Number(s);
  };
  for (const line of lines(b, 81)) {
    check(line.length === 80 && /^[ -~]+$/.test(line));
    const k = "SGDPT".indexOf(line[72]!);
    check(k === last || k === last + 1);
    last = k;
    const n = num(line.slice(73));
    check(n === counts[k]! + 1 && n <= 1000000);
    counts[k] = n;
    if (k === 2) {
      const type = num(line.slice(0, 8));
      check(type > 0 && type <= 999);
      if (n % 2) {
        check(num(line.slice(8, 16)) === total + 1);
        parameters.push(type);
      } else {
        check(type === parameters.at(-1));
        const length = num(line.slice(24, 32));
        check(length > 0);
        total += length;
        ends.push(total);
      }
    } else if (k === 3) {
      const ref = num(line.slice(64, 72));
      const index = (ref - 1) / 2,
        start = (ends[index - 1] ?? 0) + 1;
      check(
        ref % 2 === 1 &&
          ref <= counts[2]! &&
          n >= start &&
          n <= ends[index]! &&
          line.slice(0, 64).trim(),
      );
      if (n === start) check(Number(/^ *(\d+)[,;]/.exec(line)?.[1]) === parameters[index]);
    } else if (k === 4) {
      for (let i = 0; i < 4; i++)
        check(line[i * 8] === "SGDP"[i] && num(line.slice(i * 8 + 1, i * 8 + 8)) === counts[i]);
    }
  }
  check(counts.every(Boolean) && counts[2]! % 2 === 0 && counts[4] === 1 && counts[3] === total);
}

function eml(b: Buffer) {
  const prefix = b.subarray(0, 65540).toString("latin1");
  const split = /\r?\n\r?\n/.exec(prefix);
  check(split && split.index <= 65536 && !b.includes(0));
  const fields = new Set<string>();
  for (const line of prefix.slice(0, split.index).split(/\r?\n/)) {
    check(
      line.length <= 998 &&
        !/[\p{Cc}]/u.test(line.replaceAll("\t", "").replace(/[\x80-\x9f]/g, " ")),
    );
    if (/^[ \t]/.test(line)) {
      check(fields.size);
      continue;
    }
    const field = /^([!-9;-~]{1,78}):[ \t]*(.*)$/.exec(line);
    check(field);
    const name = field[1]!.toLowerCase();
    if (["from", "date", "subject", "message-id", "mime-version"].includes(name))
      check(!fields.has(name));
    if (name === "from") check(/[^@\s<>]+@[^@\s<>]+/.test(field[2]!));
    fields.add(name);
  }
  check(
    fields.has("from") && ["date", "to", "subject", "message-id"].some((name) => fields.has(name)),
  );
}

function rar(b: Buffer) {
  check(b.length >= 16);
  if (b.toString("hex", 0, 7) === "526172211a0700") {
    const len = b.readUInt16LE(12);
    check(
      len >= 13 &&
        len <= 4096 &&
        7 + len <= b.length &&
        b[9] === 0x73 &&
        !(b.readUInt16LE(10) & 0x81),
    );
    check((crc32(b.subarray(9, 7 + len)) & 65535) === b.readUInt16LE(7));
    return;
  }
  check(b.toString("hex", 0, 8) === "526172211a070100");
  let p = 12,
    end = b.length;
  function vint() {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      check(p < end);
      const c = b[p++]!;
      value += (c & 127) * 2 ** (7 * i);
      if (c < 128) return value;
    }
    throw new DocError("MAGIC_MISMATCH", 415);
  }
  const length = vint();
  end = p + length;
  check(
    length >= 3 &&
      length <= 4096 &&
      end <= b.length &&
      crc32(b.subarray(12, end)) === b.readUInt32LE(8),
  );
  check(vint() === 1);
  const flags = vint();
  check(!(flags & ~1));
  const extra = flags & 1 ? vint() : 0;
  check(!(vint() & ~12) && p + extra === end);
}

function cfb(b: Buffer, msg: boolean) {
  const free = 0xffffffff,
    eoc = 0xfffffffe;
  const u = (i: number) => b.readUInt32LE(i);
  check(
    b.length >= 1536 &&
      b.toString("hex", 0, 8) === "d0cf11e0a1b11ae1" &&
      b.readUInt16LE(28) === 65534,
  );
  const version = b.readUInt16LE(26),
    shift = b.readUInt16LE(30);
  check(
    ((version === 3 && shift === 9) || (version === 4 && shift === 12)) &&
      b.readUInt16LE(32) === 6 &&
      u(56) === 4096,
  );
  const sector = 2 ** shift,
    n = b.length / sector - 1;
  check(Number.isInteger(n) && u(44) > 0 && u(44) <= 109 && u(68) === eoc && u(72) === 0);
  const used = new Set<number>(),
    fat: number[] = [];
  function offset(id: number) {
    check(id < n);
    return (id + 1) * sector;
  }
  for (let i = 0; i < 109; i++) {
    const id = u(76 + i * 4);
    if (i >= u(44)) {
      check(id === free);
      continue;
    }
    check(!used.has(id));
    used.add(id);
    fat.push(offset(id));
  }
  function next(id: number) {
    const base = fat[Math.floor((id * 4) / sector)];
    check(base);
    return u(base + ((id * 4) % sector));
  }
  for (const id of used) check(next(id) === 0xfffffffd);
  function chain(id: number, expected?: number) {
    const blocks: Buffer[] = [];
    while (id !== eoc) {
      check(!used.has(id) && blocks.length < (expected ?? n));
      used.add(id);
      const start = offset(id);
      blocks.push(b.subarray(start, start + sector));
      id = next(id);
    }
    check(expected === undefined || blocks.length === expected);
    return Buffer.concat(blocks);
  }
  const dir = chain(u(48), version === 4 ? u(40) : undefined);
  check(dir.length >= 256 && dir.length <= 2 * MiB);
  const miniFat = chain(u(60), u(64)),
    miniUsed = new Set<number>();
  function size(i: number) {
    const len = Number(dir.readBigUInt64LE(i + 120));
    check(len <= b.length);
    return len;
  }
  const rootSize = size(0);
  const root = chain(dir.readUInt32LE(116), Math.ceil(rootSize / sector)).subarray(0, rootSize);
  function stream(i: number) {
    let id = dir.readUInt32LE(i + 116);
    const len = size(i);
    if (len >= 4096) return chain(id, Math.ceil(len / sector)).subarray(0, len);
    const chunks: Buffer[] = [];
    for (let p = 0; p < len; p += 64) {
      check(!miniUsed.has(id) && id * 4 + 4 <= miniFat.length && id * 64 + 64 <= root.length);
      miniUsed.add(id);
      chunks.push(root.subarray(id * 64, id * 64 + 64));
      id = miniFat.readUInt32LE(id * 4);
    }
    check(id === eoc);
    return Buffer.concat(chunks, len);
  }
  const seen = new Set<number>(),
    names = new Set<string>();
  const props = new Set<string>(),
    mapi = new Set<string>();
  let project = false,
    projectData = false;
  function visit(id: number, parent: string, depth: number) {
    if (id === free) return;
    const i = id * 128;
    check(depth <= 64 && i + 128 <= dir.length && !seen.has(id));
    seen.add(id);
    const length = dir.readUInt16LE(i + 64),
      type = dir[i + 66];
    check(
      length >= 4 && length <= 64 && length % 2 === 0 && dir.readUInt16LE(i + length - 2) === 0,
    );
    const name = dir.toString("utf16le", i, i + length - 2).toLowerCase();
    check(
      !/[\0\\/]|worddocument|workbook|powerpoint document|macros|vba|ole10native|encryptedpackage/.test(
        name,
      ),
    );
    const path = parent + name;
    check(!names.has(path));
    names.add(path);
    const left = dir.readUInt32LE(i + 68),
      right = dir.readUInt32LE(i + 72),
      child = dir.readUInt32LE(i + 76);
    if (!id) check(type === 5 && name === "root entry" && left === free && right === free);
    else check(type === 1 || type === 2);
    if (type === 2) {
      check(child === free);
      const bytes = stream(i);
      if (path === "__properties_version1.0") {
        check(msg && bytes.length >= 48 && (bytes.length - 32) % 16 === 0);
        for (let j = 32; j < bytes.length; j += 16) {
          const tag = bytes.readUInt32LE(j);
          if (
            [0x001a001e, 0x001a001f, 0x0037001e, 0x0037001f, 0x1000001f, 0x1000001e].includes(tag)
          )
            props.add(tag.toString(16).padStart(8, "0"));
        }
      }
      if (/^__substg1\.0_(001a|0037|1000)00(1e|1f)$/.test(path)) {
        check(bytes.length > 0);
        mapi.add(path.slice(-8));
      }
      if (
        /^ {3}1(?:14|12|0[19])\/(?:props|props9|props12|props14|tbkndx|tbkndx1|tbkndx2)$/.test(path)
      )
        projectData ||= bytes.length > 0;
    } else {
      if (/^ {3}1(?:14|12|0[19])$/.test(path)) project = true;
      visit(child, id ? `${path}/` : "", depth + 1);
    }
    visit(left, parent, depth + 1);
    visit(right, parent, depth + 1);
  }
  visit(0, "", 0);
  for (let i = 0; i < dir.length; i += 128) check(!dir[i + 66] || seen.has(i / 128));
  check(
    msg
      ? [...props].some((tag) => mapi.has(tag)) && !project
      : project && projectData && !mapi.size && !props.size,
  );
}

export function inspectCad(ext: CadExtension, b: Buffer) {
  try {
    switch (ext) {
      case "dxf":
        return dxf(b);
      case "dwg":
        check(
          b.length >= 128 &&
            /^AC10(?:12|14|15|18|21|24|27|32)$/.test(b.toString("latin1", 0, 6)) &&
            b.subarray(6, 11).every((c) => !c) &&
            b.subarray(11, 128).some(Boolean),
        );
        return;
      case "step":
      case "stp":
      case "ifc":
        return exchange(b, ext === "ifc");
      case "iges":
      case "igs":
        return iges(b);
      case "eml":
      case "msg":
      case "mpp":
        requireDoc(b.length <= 8 * MiB, "SIZE_EXCEEDED", 413);
        return ext === "eml" ? eml(b) : cfb(b, ext === "msg");
      case "7z": {
        check(
          b.length >= 32 &&
            b.toString("hex", 0, 6) === "377abcaf271c" &&
            b[6] === 0 &&
            b[7]! <= 4 &&
            crc32(b.subarray(12, 32)) === b.readUInt32LE(8),
        );
        const size = b.readBigUInt64LE(20);
        check(size > 0n && 32n + b.readBigUInt64LE(12) + size <= BigInt(b.length));
        return;
      }
      case "rar":
        return rar(b);
      case "vsdx":
        throw new DocError("MAGIC_MISMATCH", 415); // OPC must go through inspectZip.
    }
  } catch (e) {
    if (e instanceof DocError) throw e;
    throw new DocError("MAGIC_MISMATCH", 415);
  }
}
