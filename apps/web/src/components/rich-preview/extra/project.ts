const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const MAX_PROJECT_BYTES = 8 * 1024 * 1024;

export type ProjectMeta = {
  size: number;
  streams: string[];
  title: string | null;
  note: string;
};

function u16(view: DataView, at: number) {
  return view.getUint16(at, true);
}
function u32(view: DataView, at: number) {
  return view.getUint32(at, true);
}

export function listCfbNames(bytes: Uint8Array): string[] {
  if (bytes.length < 512 || !CFB.every((b, i) => bytes[i] === b)) throw Error("不是有效的复合文档");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const shift = u16(view, 0x1e);
  if (shift !== 9 && shift !== 12) throw Error("复合文档扇区大小无效");
  const sector = 1 << shift;
  const fatCount = u32(view, 0x2c);
  const dirStart = u32(view, 0x30);
  if (fatCount < 1 || fatCount > 1024) throw Error("复合文档 FAT 无效");
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < fatCount; i++) {
    const id = u32(view, 0x4c + i * 4);
    if (id === 0xffffffff) continue;
    fatSectors.push(id);
  }
  const fat: number[] = [];
  for (const id of fatSectors) {
    const at = 512 + id * sector;
    if (at + sector > bytes.length) throw Error("复合文档扇区越界");
    for (let p = 0; p < sector; p += 4) fat.push(u32(view, at + p));
  }
  const seen = new Set<number>();
  const names: string[] = [];
  let current = dirStart;
  while (current < 0xfffffffa) {
    if (seen.has(current) || seen.size > 4096) throw Error("复合文档目录存在环");
    seen.add(current);
    const at = 512 + current * sector;
    if (at + sector > bytes.length) throw Error("复合文档目录越界");
    for (let e = 0; e < sector; e += 128) {
      const nameLen = u16(view, at + e + 64);
      if (nameLen < 2 || nameLen > 64) continue;
      const chars: number[] = [];
      for (let i = 0; i < nameLen - 2; i += 2) chars.push(u16(view, at + e + i));
      const name = String.fromCharCode(...chars).replace(/\0/g, "");
      if (name) names.push(name);
    }
    current = fat[current] ?? 0xfffffffe;
  }
  return names;
}

export function inspectProject(bytes: Uint8Array): ProjectMeta {
  if (!bytes.length || bytes.length > MAX_PROJECT_BYTES) throw Error("项目文件为空或超过 8 MiB");
  const names = listCfbNames(bytes);
  const lower = names.map((n) => n.toLowerCase());
  if (lower.some((n) => n.includes("__substg1.0_") || n.includes("__properties_version1.0"))) {
    throw Error("此文件是邮件而非项目");
  }
  if (lower.some((n) => n === "worddocument" || n === "workbook" || n === "book")) {
    throw Error("伪装的项目文件已拒绝");
  }
  const evidence = names.some(
    (n) => /^(props\d+|project|var2data|tbknd)/i.test(n) || n.includes("Project"),
  );
  if (!evidence) throw Error("缺少可信的项目目录结构");
  return {
    size: bytes.length,
    streams: names.slice(0, 32),
    title: names.find((n) => /project/i.test(n)) ?? null,
    note: "仅显示项目元数据。建议另存为 PDF 或 XML 后再预览。本预览不生成甘特图。",
  };
}

export function formatProject(meta: ProjectMeta) {
  return [
    `大小：${meta.size} 字节`,
    meta.title ? `目录：${meta.title}` : "目录：未标注",
    `可见流：${meta.streams.join("、") || "未标注"}`,
    meta.note,
  ].join("\n");
}
