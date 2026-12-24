import { read, utils } from "@e965/xlsx";
import { unzipSync } from "fflate";

export const LIMITS = {
  entries: 5000,
  total: 128 * 1048576,
  item: 32 * 1048576,
  sheets: 100,
  cells: 500000,
};

type Request = {
  bytes?: ArrayBuffer;
  sheet?: number;
  row?: number;
  col?: number;
  rows?: number;
  cols?: number;
  exportOriginal?: boolean;
};

type Cell = { w?: string; v?: unknown };

let book: ReturnType<typeof read> | undefined;
let original: Uint8Array | undefined;
let reason = "";

function rejectRemote(files: Record<string, Uint8Array>) {
  for (const [name, data] of Object.entries(files)) {
    if (/externalLink|vbaProject\.bin/i.test(name)) throw Error("REMOTE_OR_MACRO");
    if (
      /\.rels$/i.test(name) &&
      /TargetMode\s*=\s*["']External/i.test(new TextDecoder().decode(data))
    )
      throw Error("REMOTE_OR_MACRO");
  }
}

export function sheetCell(ws: Record<string, unknown> | undefined, r: number, c: number) {
  const dense = (ws?.["!data"] as Cell[][] | undefined)?.[r]?.[c];
  if (dense) return dense;
  const addr = utils.encode_cell({ r, c });
  return ws?.[addr] as Cell | undefined;
}

export function assertUnzipBudget(
  files: Record<string, Uint8Array>,
  packedBytes: number,
  limits = LIMITS,
) {
  let actual = 0;
  let count = 0;
  for (const data of Object.values(files)) {
    count += 1;
    actual += data.byteLength;
    if (count > limits.entries || data.byteLength > limits.item || actual > limits.total)
      return { ok: false as const, actual };
  }
  if (packedBytes > 0 && actual > packedBytes * 1000) return { ok: false as const, actual };
  return { ok: true as const, actual };
}

export function readSheetWindow(current: ReturnType<typeof read>, data: Request, limits = LIMITS) {
  const names = current.SheetNames;
  const sheet = Math.max(0, Math.min(data.sheet ?? 0, names.length - 1));
  const ws = current.Sheets[names[sheet] ?? ""] as Record<string, unknown> | undefined;
  const range = ws?.["!ref"]
    ? utils.decode_range(String(ws["!ref"]))
    : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  const row = data.row ?? 0;
  const col = data.col ?? 0;
  const rows = data.rows ?? 100;
  const cols = data.cols ?? 20;
  const cells: string[][] = [];
  let filled = 0;
  for (let r = row; r < Math.min(range.e.r + 1, row + rows); r++) {
    const line: string[] = [];
    for (let c = col; c < Math.min(range.e.c + 1, col + cols); c++) {
      const cell = sheetCell(ws, r, c);
      if (cell) filled++;
      if (filled > limits.cells)
        return { stopped: true as const, reason: "OVER_BUDGET", canExport: true };
      line.push(String(cell?.w ?? cell?.v ?? ""));
    }
    cells.push(line);
  }
  return {
    names,
    sheet,
    row,
    col,
    totalRows: range.e.r + 1,
    totalCols: range.e.c + 1,
    cells,
    readonly: true as const,
  };
}

export function openSheetBytes(bytes: Uint8Array, limits = LIMITS) {
  let total = 0,
    count = 0,
    skipped = false;
  const files = unzipSync(bytes, {
    filter: (item) => {
      total += item.originalSize;
      if (++count > limits.entries || total > limits.total || item.originalSize > limits.item) {
        skipped = true;
        return false;
      }
      return true;
    },
  });
  const budget = assertUnzipBudget(files, bytes.byteLength, limits);
  if (skipped || !budget.ok)
    return { stopped: true as const, reason: "OVER_BUDGET", canExport: true };
  rejectRemote(files);
  const next = read(bytes, {
    type: "array",
    cellHTML: false,
    cellFormula: false,
    cellText: true,
    dense: true,
  });
  if ((next.SheetNames?.length ?? 0) > limits.sheets)
    return { stopped: true as const, reason: "OVER_BUDGET", canExport: true };
  return { book: next };
}

function post(message: unknown) {
  (self as unknown as { postMessage: (value: unknown) => void }).postMessage(message);
}

function onSheetWindowMessage({ data }: { data: Request }) {
  try {
    if (data.exportOriginal) {
      post({ original: original ? original.slice().buffer : null });
      return;
    }
    if (data.bytes) {
      original = new Uint8Array(data.bytes);
      reason = "";
      const opened = openSheetBytes(original);
      if ("stopped" in opened) {
        reason = opened.reason ?? "OVER_BUDGET";
        book = undefined;
        post(opened);
        return;
      }
      book = opened.book;
    }
    if (!book) {
      post({ stopped: true, reason: reason || "UNREADABLE", canExport: !!original });
      return;
    }
    const page = readSheetWindow(book, data);
    if ("stopped" in page && page.stopped) {
      post(page);
      return;
    }
    post(page);
  } catch {
    post({ stopped: true, reason: "UNREADABLE", canExport: !!original });
  }
}

if (typeof self !== "undefined") {
  (self as unknown as { onmessage: ((event: { data: Request }) => void) | null }).onmessage =
    onSheetWindowMessage;
}
