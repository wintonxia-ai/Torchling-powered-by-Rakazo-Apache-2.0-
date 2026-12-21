import type { WorkBook } from "@e965/xlsx";
import { utils } from "@e965/xlsx";
export type Cell = { value: string; rows: number; cols: number; numeric: boolean } | null;
export type SheetPage = {
  names: string[];
  row: number;
  col: number;
  totalRows: number;
  totalCols: number;
  cells: Cell[][];
  columns: string[];
};
export function sheetPage(book: WorkBook, sheet: number, row: number, col: number) {
  const ws = book.Sheets[book.SheetNames[sheet]!];
  if (!ws) throw Error("无工作表");
  const end = utils.decode_range(ws["!ref"] ?? "A1").e;

  const last = Math.min(end.r + 1, row + 101),
    right = Math.min(end.c + 1, col + 50);

  const merges = ws["!merges"] ?? [];
  const value = (r: number, c: number, rows = 1, cols = 1) => {
    const cell = ws["!data"]?.[r]?.[c] ?? ws[utils.encode_cell({ r, c })];
    return {
      value: String(cell?.w ?? cell?.v ?? "").slice(0, 32768),
      numeric: cell?.t === "n",
      rows,
      cols,
    };
  };
  function section(start: number, stopRow: number) {
    const cells: Cell[][] = [];
    for (let r = start; r < stopRow; r++) {
      const line: Cell[] = [];
      for (let c = col; c < right; c++) line.push(value(r, c));
      cells.push(line);
    }
    for (const { s, e } of merges) {
      const top = Math.max(start, s.r),
        bottom = Math.min(stopRow, e.r + 1),
        left = Math.max(col, s.c),
        stop = Math.min(right, e.c + 1);
      if (top >= bottom || left >= stop) continue;
      for (let r = top; r < bottom; r++)
        for (let c = left; c < stop; c++) cells[r - start]![c - col] = null;
      cells[top - start]![left - col] = value(s.r, s.c, bottom - top, stop - left);
    }
    return cells;
  }
  const cells = [...section(0, 1), ...section(row + 1, last)];
  const result: SheetPage = {
    names: book.SheetNames,
    row,
    col,
    totalRows: end.r + 1,
    totalCols: end.c + 1,
    columns: Array.from({ length: right - col }, (_, i) => utils.encode_col(col + i)),
    cells,
  };
  return result;
}
