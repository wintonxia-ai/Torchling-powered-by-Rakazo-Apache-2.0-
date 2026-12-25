import type { LucideIcon } from "lucide-react";
import {
  Box,
  DraftingCompass,
  File,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  Presentation,
} from "lucide-react";

export type FileKind = {
  id: string;
  Icon: LucideIcon;
  color: string;
};

const kinds: Record<string, FileKind> = {
  torchdoc: { id: "torchdoc", Icon: FileText, color: "text-emerald-600" },
  doc: { id: "office-doc", Icon: FileText, color: "text-blue-600" },
  sheet: { id: "office-sheet", Icon: FileSpreadsheet, color: "text-green-600" },
  slide: { id: "office-slide", Icon: Presentation, color: "text-orange-500" },
  pdf: { id: "pdf", Icon: FileText, color: "text-red-600" },
  model: { id: "model", Icon: Box, color: "text-violet-600" },
  cad: { id: "cad", Icon: DraftingCompass, color: "text-cyan-600" },
  text: { id: "text", Icon: FileText, color: "text-indigo-500" },
  archive: { id: "archive", Icon: FileArchive, color: "text-amber-500" },
  image: { id: "image", Icon: FileImage, color: "text-pink-500" },
  other: { id: "other", Icon: File, color: "text-slate-500" },
};

const extKind: Record<string, keyof typeof kinds> = {
  torchdoc: "torchdoc",
  tldoc: "torchdoc",
  native: "torchdoc",
  torchling: "torchdoc",
  doc: "doc",
  docx: "doc",
  xls: "sheet",
  xlsx: "sheet",
  csv: "sheet",
  ppt: "slide",
  pptx: "slide",
  pdf: "pdf",
  obj: "model",
  stl: "model",
  glb: "model",
  gltf: "model",
  dxf: "cad",
  dwg: "cad",
  step: "cad",
  stp: "cad",
  ifc: "cad",
  md: "text",
  markdown: "text",
  txt: "text",
  zip: "archive",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
};

export function fileKind(name: string, media = ""): FileKind {
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  if (ext && extKind[ext]) return kinds[extKind[ext]]!;
  if (/^image\//i.test(media)) return kinds.image!;
  if (/pdf/i.test(media)) return kinds.pdf!;
  if (/zip|compressed/i.test(media)) return kinds.archive!;
  if (/sheet|excel|csv/i.test(media)) return kinds.sheet!;
  if (/presentation|powerpoint/i.test(media)) return kinds.slide!;
  if (/word|msword/i.test(media)) return kinds.doc!;
  return kinds.other!;
}

export function middleEllipsis(name: string, limit = 18) {
  const label = name.trim();
  if (label.length <= limit) return label;
  const dot = label.lastIndexOf(".");
  const ext = dot > 0 && label.length - dot <= 12 ? label.slice(dot) : "";
  const stem = ext ? label.slice(0, -ext.length) : label;
  const budget = Math.max(6, limit - ext.length - 1);
  const head = Math.ceil(budget / 2);
  const tail = Math.floor(budget / 2);
  return `${stem.slice(0, head)}…${stem.slice(Math.max(0, stem.length - tail))}${ext}`;
}

export const createDocHints = [
  {
    value: "torchdoc",
    label: "原生协作文档 (.torchdoc)",
    hint: "轻量极速多人实时共编，适合一起改方案和纪要。",
  },
  {
    value: "md",
    label: "Markdown",
    hint: "适合写带标题和列表的说明，保存为纯文本。",
  },
  {
    value: "txt",
    label: "纯文本",
    hint: "适合不需要排版的备忘和草稿。",
  },
] as const;

export const officeDocScenes = [
  { label: "Word 文档", hint: "适合对外正式文稿和复杂排版，请上传已有 .docx / .doc。" },
  { label: "表格", hint: "适合数字、清单和公式计算，请上传已有 .xlsx / .xls / .csv。" },
  { label: "演示", hint: "适合路演和汇报幻灯片，请上传已有 .pptx / .ppt。" },
  { label: "Markdown / 纯文本", hint: "适合本机轻量说明和备忘，可在此直接新建。" },
] as const;
