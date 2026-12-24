export type ArchiveKind = "7z" | "rar4" | "rar5";

export type ArchiveHeader = {
  kind: ArchiveKind;
  size: number;
  version?: string;
  volume: boolean;
  encrypted: boolean;
  damaged: boolean;
  note: string;
};

const SIG_7Z = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
const SIG_RAR4 = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00];
const SIG_RAR5 = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];

function starts(bytes: Uint8Array, sig: number[]) {
  return sig.every((b, i) => bytes[i] === b);
}

function u32(view: DataView, at: number) {
  return view.getUint32(at, true);
}

function u64(view: DataView, at: number) {
  const lo = view.getUint32(at, true);
  const hi = view.getUint32(at + 4, true);
  if (hi > 0x1fffff) throw Error("7z 头偏移超出安全范围");
  return hi * 2 ** 32 + lo;
}

export function read7zHeader(bytes: Uint8Array, size = bytes.length): ArchiveHeader {
  if (bytes.length < 32) throw Error("7z 文件头不完整");
  if (!starts(bytes, SIG_7Z)) throw Error("不是有效的 7z 文件");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const major = bytes[6]!;
  const minor = bytes[7]!;
  if (major !== 0) throw Error("不支持的 7z 版本");
  const nextOffset = u64(view, 12);
  const nextSize = u64(view, 20);
  const startCrc = u32(view, 8);
  const damaged = nextOffset + nextSize + 32 > size || nextSize > size;
  if (nextOffset < 0 || nextSize < 0) throw Error("7z 起始头损坏");
  return {
    kind: "7z",
    size,
    version: `${major}.${minor}`,
    volume: false,
    encrypted: false,
    damaged,
    note: damaged
      ? "7z 起始头偏移越界或损坏，已拒绝解包。"
      : `7z 容器，版本 ${major}.${minor}，起始头校验 ${startCrc.toString(16)}。本预览不解包、不列出内容。`,
  };
}

export function readRarHeader(bytes: Uint8Array, size = bytes.length): ArchiveHeader {
  if (starts(bytes, SIG_RAR5)) {
    if (bytes.length < 12) throw Error("RAR5 文件头不完整");
    const flags = bytes.length > 13 ? bytes[12]! : 0;
    return {
      kind: "rar5",
      size,
      version: "5",
      volume: Boolean(flags & 0x01),
      encrypted: Boolean(flags & 0x04) || Boolean(flags & 0x08),
      damaged: size < 16,
      note: "RAR5 容器。本预览仅识别签名与有限头，不解包、不列出目录。",
    };
  }
  if (starts(bytes, SIG_RAR4)) {
    if (bytes.length < 14) throw Error("RAR 文件头不完整");
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headSize = view.getUint16(12, true);
    const flags = bytes.length > 10 ? view.getUint16(10, true) : 0;
    const damaged = headSize < 7 || 7 + headSize > size;
    return {
      kind: "rar4",
      size,
      version: "4",
      volume: Boolean(flags & 0x0001),
      encrypted: Boolean(flags & 0x0080) || Boolean(flags & 0x0004),
      damaged,
      note: damaged
        ? "RAR 头损坏，已拒绝。"
        : "RAR4 容器。本预览仅识别签名与有限头，不解包、不列出目录。",
    };
  }
  throw Error("不是有效的 RAR 文件");
}

export function inspectArchive(ext: string, bytes: Uint8Array, size = bytes.length): ArchiveHeader {
  if (ext === "7z") return read7zHeader(bytes, size);
  if (ext === "rar") return readRarHeader(bytes, size);
  throw Error("不是受支持的归档头");
}

export function formatArchive(header: ArchiveHeader) {
  const flags = [
    header.volume ? "分卷" : "",
    header.encrypted ? "加密" : "",
    header.damaged ? "损坏" : "",
  ].filter(Boolean);
  return [
    `类型：${header.kind.toUpperCase()}`,
    header.version ? `版本：${header.version}` : "",
    `大小：${header.size} 字节`,
    flags.length ? `状态：${flags.join("、")}` : "状态：仅元数据",
    header.note,
  ]
    .filter(Boolean)
    .join("\n");
}
