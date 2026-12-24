import type { CellObject } from "@e965/xlsx";
import { read, utils, write } from "@e965/xlsx";
import { Button, Input } from "@rakazo/ui-web";
import type { ICellData, IWorksheetData, Nullable } from "@univerjs/core";
import {
  CellValueType,
  LifecycleService,
  LifecycleStages,
  LocaleType,
  Univer,
} from "@univerjs/core";
import { FUniver } from "@univerjs/core/facade";
import { UniverFormulaEnginePlugin } from "@univerjs/engine-formula";
import { UniverSheetsPlugin } from "@univerjs/sheets";
import zhSheets from "@univerjs/sheets/locale/zh-CN";
import { CalculationMode, UniverSheetsFormulaPlugin } from "@univerjs/sheets-formula";
import zhFormula from "@univerjs/sheets-formula/locale/zh-CN";
import "@univerjs/sheets/facade";
import "@univerjs/engine-formula/facade";
import "@univerjs/sheets-formula/facade";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Filter,
  MessageSquare,
  Rows2,
  Sigma,
  Table2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { child, nodes } from "../../rich-preview/office";
import { requireActive } from "../api";
import type { EditorProps, SavePayload } from "../types";
import { annotationText, base, visibleLabel } from "../types";

const { encode_cell: address, encode_col: letter, decode_cell: cell, decode_range: range } = utils;
const invalid = () => Error("暂不支持安全编辑此工作簿，请使用离线阅读。");
export const SHEET_EDIT_LIMIT = 20_971_520;
let sheetCircuitOpen = false;
export function setSheetCircuitOpen(open: boolean) {
  sheetCircuitOpen = open;
}
export function sheetForceReadonly(sizeBytes: number, circuitOpen = sheetCircuitOpen) {
  return circuitOpen || sizeBytes > SHEET_EDIT_LIMIT;
}
type WindowPage = {
  names?: string[];
  sheet?: number;
  cells?: string[][];
  totalRows?: number;
  totalCols?: number;
  stopped?: boolean;
  reason?: string;
  canExport?: boolean;
  readonly?: boolean;
};
type Grid = Record<number, Record<number, ICellData>>;
type Sheet = {
  name: string;
  cells: Grid;
  rows: number;
  cols: number;
  notes: Map<string, string>;
  path?: string;
  xml?: Document;
  changes: Set<string>;
  filter?: { column: number; value: string };
  filterDirty?: boolean;
  freezeDirty?: boolean;
  freezeRows: number;
  freezeCols: number;
};
const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
function cellInput(input: string): ICellData {
  if (input.startsWith("=") && input.length > 1) return { f: input };
  if (number.test(input) && input.length < 16) return { v: Number(input), t: CellValueType.NUMBER };
  return { v: input, t: CellValueType.STRING };
}
function blank(name: string): Sheet {
  return {
    name,
    rows: 1,
    cols: 1,
    cells: {},
    changes: new Set(),
    notes: new Map(),
    freezeRows: 0,
    freezeCols: 0,
  };
}
function put(sheet: Sheet, r: number, c: number, value: ICellData) {
  if (r >= 1048576 || c >= 16384) throw invalid();
  sheet.rows = Math.max(sheet.rows, r + 1);
  sheet.cols = Math.max(sheet.cols, c + 1);
  sheet.cells[r] ??= {};
  sheet.cells[r][c] = value;
}

export function csvSource(data: Uint8Array) {
  // Keep the read-only boundary even when a ticket changes during an edit.
  if (data.byteLength > 1024 * 1024) throw invalid();
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  if (text.includes("\0")) throw invalid();
  const first = text.split(/\r?\n/, 1)[0]?.replace(/"(?:[^"]|"")*"/g, "") ?? "";
  const delimiter = [",", ";", "\t"].sort(
    (a, b) => first.split(b).length - first.split(a).length,
  )[0]!;
  const newline = text.includes("\r\n") ? "\r\n" : text.includes("\r") ? "\r" : "\n";
  const sheet = blank("Sheet1");
  let r = 0,
    c = 0,
    quoted = false,
    part = "",
    fields = 0;
  const raw = new Map<string, string>();
  function field() {
    if (++fields > 500000) throw invalid();
    raw.set(address({ r, c }), part);
    put(sheet, r, c++, cellInput(part));
    part = "";
  }
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        part += '"';
        i++;
      } else if (quoted || !part) quoted = !quoted;
      else part += ch;
    } else if (quoted) part += ch;
    else if (ch === delimiter) field();
    else if (ch === "\r" || ch === "\n") {
      field();
      if (ch === "\r" && text[i + 1] === "\n") i++;
      r++;
      c = 0;
    } else part += ch;
  }
  if (quoted) throw invalid();
  if (part || c || !/[\r\n]$/.test(text)) field();
  return {
    sheet,
    delimiter,
    newline,
    raw,
    bom: data[0] === 239 && data[1] === 187 && data[2] === 191,
    final: /[\r\n]$/.test(text),
  };
}
function xml(bytes?: Uint8Array) {
  if (!bytes) throw invalid();
  const source = strFromU8(bytes);
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw invalid();
  const doc = new DOMParser().parseFromString(source, "application/xml");
  if (child(doc, "parsererror")) throw invalid();
  return doc;
}
function xlsxSource(bytes: Uint8Array) {
  let total = 0,
    count = 0;
  const files = unzipSync(bytes, {
    filter: (item) => {
      total += item.originalSize;
      if (
        ++count > 5000 ||
        total > 128 * 1048576 ||
        item.originalSize > 32 * 1048576 ||
        /vbaProject\.bin|\.\.\/|^\/|\\/i.test(item.name)
      )
        throw invalid();
      return true;
    },
  });
  const root = xml(files["xl/workbook.xml"]);
  const rels = nodes(xml(files["xl/_rels/workbook.xml.rels"]), "Relationship");
  const list = nodes(root, "sheet");
  if (!list.length || list.length > 100) throw invalid();
  const source = read(bytes, {
    type: "array",
    cellHTML: false,
    cellFormula: true,
    cellText: false,
  });
  let filled = 0;
  const sheets = list.map((el) => {
    const name = el.getAttribute("name")!;
    const rel = rels.find((r) => r.getAttribute("Id") === el.getAttribute("r:id"));
    const file = rel?.getAttribute("Target");
    if (
      !file ||
      rel?.getAttribute("TargetMode") === "External" ||
      (el.getAttribute("state") ?? "visible") !== "visible"
    )
      throw invalid();
    const path = file.startsWith("/") ? file.slice(1) : `xl/${file}`;
    if (!/^xl\/worksheets\/[^/]+\.xml$/.test(path)) throw invalid();
    const doc = xml(files[path]);
    if (child(doc, "sheetProtection") || nodes(doc, "f").some((f) => f.hasAttribute("t")))
      throw invalid();
    const sheet = blank(name);
    sheet.xml = doc;
    sheet.path = path;
    const original = source.Sheets[name];
    if (!original) throw invalid();
    for (const key of Object.keys(original)) {
      if (key.startsWith("!")) continue;
      if (++filled > 500000) throw invalid();
      const entry: CellObject = original[key];
      const { r, c } = cell(key);
      if (entry.c) sheet.notes.set(key, entry.c.map((n) => n.t).join("\n"));
      put(
        sheet,
        r,
        c,
        entry.f
          ? { f: `=${entry.f}` }
          : entry.t === "n"
            ? { v: Number(entry.v), t: CellValueType.NUMBER }
            : entry.t === "b"
              ? { v: entry.v ? 1 : 0, t: CellValueType.BOOLEAN }
              : { v: String(entry.v ?? ""), t: CellValueType.STRING },
      );
    }
    const pane = child(doc, "pane");
    if (pane) {
      if (pane.getAttribute("state") !== "frozen") throw invalid();
      sheet.freezeRows = Number(pane.getAttribute("ySplit"));
      sheet.freezeCols = Number(pane.getAttribute("xSplit"));
      if (sheet.freezeRows > 30 || sheet.freezeCols > 12) throw invalid();
    }
    const filter = child(doc, "autoFilter");
    if (filter) {
      const cols = nodes(filter, "filterColumn"),
        values = nodes(filter, "filter");
      if (cols.length > 1 || (cols.length && values.length !== 1)) throw invalid();
      const column = cols[0],
        value = values[0]?.getAttribute("val");
      if (column && value)
        sheet.filter = {
          column: Number(column.getAttribute("colId")) + range(filter.getAttribute("ref")!).s.c,
          value,
        };
    }
    return sheet;
  });
  return { sheets, files };
}
function updateSheet(sheet: Sheet, grid: Record<number, Record<number, Nullable<ICellData>>>) {
  const doc = sheet.xml!;
  const sheetData = child(doc, "sheetData");
  if (!sheetData) throw invalid();
  function make(tag: string, attrs: Record<string, string> = {}) {
    const el = doc.createElementNS(doc.documentElement.namespaceURI, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    return el;
  }
  const rows = new Map(nodes(sheetData, "row").map((row) => [Number(row.getAttribute("r")), row]));
  const cells = new Map(nodes(sheetData, "c").map((el) => [el.getAttribute("r"), el]));
  for (const [pos, node] of cells) {
    if (!pos || !child(node, "f")) continue;
    const { r, c } = cell(pos);
    const value = grid[r]?.[c];
    if (value?.f) sheet.changes.add(pos);
  }
  for (const pos of sheet.changes) {
    const { r, c } = cell(pos);
    let row = rows.get(r + 1);
    if (!row) {
      row = make("row", { r: String(r + 1) });
      sheetData.insertBefore(
        row,
        Array.from(sheetData.children).find((n) => Number(n.getAttribute("r")) > r + 1) ?? null,
      );
      rows.set(r + 1, row);
    }
    let node = cells.get(pos);
    if (!node) {
      node = make("c", { r: pos });
      row.insertBefore(
        node,
        Array.from(row.children).find((n) => cell(n.getAttribute("r") ?? "A1").c > c) ?? null,
      );
    }
    const data = grid[r]?.[c];
    node.replaceChildren();
    node.removeAttribute("t");
    if (data?.f) {
      const f = make("f");
      f.textContent = data.f.slice(1);
      node.append(f);
    }
    if (data?.v == null) continue;
    const v = String(data.v);
    if (typeof data.v === "string" && !data.f) {
      const inline = make("is"),
        text = make("t");
      node.setAttribute("t", "inlineStr");
      text.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:space", "preserve");
      text.textContent = v;
      inline.append(text);
      node.append(inline);
    } else {
      if (data.t === CellValueType.BOOLEAN) node.setAttribute("t", "b");
      else if (typeof data.v === "string") node.setAttribute("t", v.startsWith("#") ? "e" : "str");
      const val = make("v");
      val.textContent = v;
      node.append(val);
    }
  }
  const extent = `A1:${address({ r: sheet.rows - 1, c: sheet.cols - 1 })}`;
  const dimension = child(doc, "dimension");
  if (dimension && sheet.changes.size) {
    const end = range(dimension.getAttribute("ref") || "A1").e;
    dimension.setAttribute(
      "ref",
      `A1:${address({ r: Math.max(end.r, sheet.rows - 1), c: Math.max(end.c, sheet.cols - 1) })}`,
    );
  }
  if (sheet.freezeDirty) {
    let views = child(doc, "sheetViews");
    if (!views) {
      views = make("sheetViews");
      doc.documentElement.insertBefore(
        views,
        child(doc, "sheetFormatPr") ?? child(doc, "cols") ?? sheetData,
      );
    }
    const view =
      child(views, "sheetView") ?? views.appendChild(make("sheetView", { workbookViewId: "0" }));
    child(view, "pane")?.remove();
    const { freezeRows: r, freezeCols: c } = sheet;
    if (r || c)
      view.prepend(
        make("pane", {
          state: "frozen",
          xSplit: String(c),
          ySplit: String(r),
          topLeftCell: address({ r, c }),
          activePane: r && c ? "bottomRight" : r ? "bottomLeft" : "topRight",
        }),
      );
  }
  if (sheet.filterDirty || sheet.filter) {
    child(doc, "autoFilter")?.remove();
    if (sheet.filter) {
      const auto = make("autoFilter", { ref: extent });
      auto
        .appendChild(make("filterColumn", { colId: String(sheet.filter.column) }))
        .appendChild(make("filters"))
        .appendChild(make("filter", { val: sheet.filter.value }));
      sheetData.after(auto);
    }
    for (const [n, row] of rows) {
      if (n === 1) continue;
      if (
        sheet.filter &&
        String(grid[n - 1]?.[sheet.filter.column]?.v ?? "") !== sheet.filter.value
      )
        row.setAttribute("hidden", "1");
      else row.removeAttribute("hidden");
    }
  }
  return strToU8(new XMLSerializer().serializeToString(doc));
}
function toBase64(bytes: Uint8Array) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 24576)
    text += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)));
  return text;
}

// The Univer workbook owns the values, formulas and freeze state. Keep unsupported
// OOXML parts byte-for-byte instead of flattening the workbook to an array.
export function openSheet(bytes: Uint8Array, csv: boolean, refresh: () => void) {
  const text = csv ? csvSource(bytes) : undefined;
  const book = text ? undefined : xlsxSource(bytes);
  const sheets = book?.sheets ?? [text!.sheet];
  const univer = new Univer({
    locale: LocaleType.ZH_CN,
    locales: { [LocaleType.ZH_CN]: { ...zhSheets, ...zhFormula } },
  });
  try {
    univer.registerPlugin(UniverFormulaEnginePlugin);
    univer.registerPlugin(UniverSheetsPlugin);
    univer.registerPlugin(UniverSheetsFormulaPlugin, {
      initialFormulaComputing: CalculationMode.FORCED,
    });
    const api = FUniver.newAPI(univer);
    const data: Record<string, Partial<IWorksheetData>> = {};
    for (const [index, sheet] of sheets.entries()) {
      const id = `sheet${index}`;
      const { freezeCols: x, freezeRows: y } = sheet;
      data[id] = {
        id,
        name: sheet.name,
        rowCount: Math.min(1048576, Math.max(sheet.rows + 100, 200)),
        columnCount: Math.min(16384, Math.max(sheet.cols + 20, 52)),
        cellData: sheet.cells,
        freeze: { startRow: y || -1, startColumn: x || -1, ySplit: y, xSplit: x },
      };
    }
    const workbook = api.createWorkbook({
      id: crypto.randomUUID(),
      name: "工作簿",
      sheetOrder: Object.keys(data),
      sheets: data,
    });
    // The React grid supplies rendering. Browser formula services start at Rendered.
    const lifecycle = univer.__getInjector().get(LifecycleService);
    if (lifecycle.stage < LifecycleStages.Rendered) lifecycle.stage = LifecycleStages.Rendered;
    const formula = api.getFormula();
    const subscription = formula.calculationEnd(refresh);
    function edit(index: number, pos: string, input: string) {
      const { r, c } = cell(pos),
        sheet = sheets[index]!;
      const next = cellInput(input);
      workbook
        .getSheets()
        [index]!.getRange(pos)
        .setValue({ ...next, f: next.f ?? null, v: next.v ?? null, t: next.t ?? null });
      sheet.changes.add(pos);
      sheet.rows = Math.max(sheet.rows, r + 1);
      sheet.cols = Math.max(sheet.cols, c + 1);
      refresh();
    }
    function freeze(index: number, rows: boolean) {
      const sheet = sheets[index]!,
        model = workbook.getSheets()[index]!;
      if (rows) model.setFrozenRows(sheet.freezeRows ? 0 : 1);
      else model.setFrozenColumns(sheet.freezeCols ? 0 : 1);
      const freeze = model.getFreeze();
      sheet.freezeCols = freeze.xSplit;
      sheet.freezeRows = freeze.ySplit;
      sheet.freezeDirty = true;
      refresh();
    }
    function values(index: number): Record<number, Record<number, Nullable<ICellData>>> {
      return workbook.getSheets()[index]!.getSheet().getCellMatrix().getMatrix();
    }
    function encodeCsv(formulas: boolean) {
      if (!text) throw invalid();
      const { sheet, delimiter, newline } = text;
      const grid = values(0);
      const lines = Array.from({ length: sheet.rows }, (_, r) =>
        Array.from({ length: sheet.cols }, (_, c) => {
          const data = grid[r]?.[c];
          const pos = address({ r, c });
          const original = !sheet.changes.has(pos) ? text.raw.get(pos) : undefined;
          const value = String(
            data?.f ? (formulas ? data.f : (data.v ?? "")) : (original ?? data?.v ?? ""),
          );
          return value.includes(delimiter) || /["\n\r]/.test(value)
            ? `"${value.replaceAll('"', '""')}"`
            : value;
        }).join(delimiter),
      );
      return (text.bom ? "\uFEFF" : "") + lines.join(newline) + (text.final ? newline : "");
    }
    function encodeXlsx(notes?: Map<string, string>) {
      if (!book) {
        const target = utils.book_new();
        const sheet = utils.aoa_to_sheet([]),
          grid = values(0);
        for (const [r, row] of Object.entries(grid))
          for (const [c, data] of Object.entries(row)) {
            sheet[address({ r: Number(r), c: Number(c) })] = {
              v: data?.v,
              t: typeof data?.v === "number" ? "n" : "s",
              f: data?.f?.slice(1),
            };
          }
        sheet["!ref"] = `A1:${address({ r: sheets[0]!.rows - 1, c: sheets[0]!.cols - 1 })}`;
        for (const [key, note] of notes ?? []) {
          const entry = sheet[key] ?? { v: "", t: "s" };
          utils.cell_add_comment(entry, note, "炬灵");
          sheet[key] = entry;
        }
        utils.book_append_sheet(target, sheet, "Sheet1");
        return new Uint8Array(write(target, { type: "array", bookType: "xlsx" }));
      }
      const files = { ...book.files };
      for (const [i, sheet] of sheets.entries()) files[sheet.path!] = updateSheet(sheet, values(i));
      return zipSync(files, { level: 3 });
    }
    return {
      sheets,
      text,
      values,
      workbook,
      edit,
      freeze,
      encodeCsv,
      encodeXlsx,
      dispose() {
        subscription.dispose();
        univer.dispose();
      },
    };
  } catch (error) {
    univer.dispose();
    throw error;
  }
}
type Model = ReturnType<typeof openSheet>;
const block = 100,
  width = 20;
const indices = (count: number, start: number, frozen: number, limit: number) =>
  Array.from({ length: Math.min(limit, Math.max(0, count - start)) }, (_, i) => i + start).filter(
    (i) => i >= frozen,
  );
export default function UniverSheetAdapter({
  ticket,
  blob,
  controls,
  signal,
  editable,
  annotations,
  callbacks,
  fail,
}: EditorProps) {
  const [model, connect] = useState<Model>();
  const [, refresh] = useState(0);
  const [index, activate] = useState(0);
  const [pos, select] = useState("A1");
  const [draft, change] = useState<string>();
  const [filtering, filter] = useState(false);
  const [frozen, lock] = useState(false);
  const [selection, mark] = useState("A1");
  const [formulas, mode] = useState(true);
  const [dirty, setDirty] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const csv = ticket.ext.toLowerCase() === "csv";
  const degraded =
    !csv && sheetForceReadonly(Math.max(ticket.sizeBytes, blob.size), sheetCircuitOpen);
  const [page, setPage] = useState<WindowPage>();
  const [windowSheet, setWindowSheet] = useState(0);
  const [windowRow, setWindowRow] = useState(0);
  const workerRef = useRef<Worker>(null);
  const writable = editable && !frozen && !degraded;
  function requestWindow(sheet: number, row: number) {
    workerRef.current?.postMessage({ sheet, row, col: 0, rows: block, cols: width });
  }
  useEffect(() => {
    let active = true;
    let book: Model | undefined;
    let worker: Worker | undefined;
    if (degraded) {
      worker = new Worker(new URL("./sheet-window.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      worker.onmessage = (event: MessageEvent<WindowPage>) => {
        if (active && !signal.aborted) setPage(event.data);
      };
      worker.onerror = () => {
        if (active && !signal.aborted) fail(Error("表格只读解析失败"));
      };
      void blob
        .arrayBuffer()
        .then((data) => {
          if (!active || signal.aborted) return;
          worker?.postMessage({ bytes: data, sheet: 0, row: 0, col: 0, rows: block, cols: width }, [
            data,
          ]);
        })
        .catch((error) => {
          if (active && !signal.aborted) fail(error);
        });
      return () => {
        active = false;
        worker?.terminate();
        workerRef.current = null;
      };
    }
    void blob
      .arrayBuffer()
      .then((data) => {
        if (!active || signal.aborted) return;
        book = openSheet(new Uint8Array(data), csv, () => {
          if (active && !signal.aborted) refresh((n) => n + 1);
        });
        connect(book);
      })
      .catch((error) => {
        if (active && !signal.aborted) fail(error);
      });
    return () => {
      active = false;
      book?.dispose();
    };
  }, [blob, csv, degraded, signal, fail]);
  const sheet = model?.sheets[index];
  const grid = model?.values(index);
  const { r, c } = cell(pos);
  const selected = grid?.[r]?.[c];
  const raw = String(selected?.f ?? selected?.v ?? "");
  function focus(i: number, location: string, area = location) {
    if (!model?.sheets[i] || signal.aborted) return;
    const { r, c } = cell(location);
    const selected = model.sheets[i]!;
    if (
      r < 0 ||
      c < 0 ||
      r >= Math.min(1048576, Math.max(selected.rows + 100, 200)) ||
      c >= Math.min(16384, Math.max(selected.cols + 20, 52))
    )
      return;
    if (i !== index) model.workbook.setActiveSheet(model.workbook.getSheets()[i]!);
    activate(i);
    select(location);
    mark(area);
    change(undefined);
    const data = model.values(i)[r]?.[c];
    callbacks.onSelectionChange(
      { kind: "sheet_range", sheetName: selected.name, a1Range: area },
      String(data?.f ?? data?.v ?? "").slice(0, 200),
    );
  }
  function changed() {
    setDirty(true);
    callbacks.onDirtyChange(true);
    refresh((n) => n + 1);
  }
  function commit() {
    if (!writable || !model || draft === undefined) return;
    requireActive(ticket, signal);
    if (draft !== raw) {
      model.edit(index, pos, draft);
      changed();
    }
    change(undefined);
  }
  useEffect(() => {
    controls.freeze = () => {
      lock(true);
      change(undefined);
    };
    controls.highlight = (a) => {
      if (
        !model ||
        a.kind !== "sheet_range" ||
        !/^[A-Z]{1,3}[1-9]\d{0,6}(:[A-Z]{1,3}[1-9]\d{0,6})?$/.test(a.a1Range)
      )
        return;
      focus(
        model.sheets.findIndex((s) => s.name === a.sheetName),
        a.a1Range.split(":")[0]!,
        a.a1Range,
      );
    };
    controls.save = (): SavePayload | null => {
      if (degraded || !model || !writable || (!dirty && draft === undefined)) return null;
      requireActive(ticket, signal);
      commit();
      return {
        ...base(ticket),
        logicalPatchSummary: csv ? "更新 CSV 单表" : "更新工作簿",
        ...(csv
          ? { contentType: "text/csv", bodyUtf8: model.encodeCsv(formulas) }
          : {
              contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              bodyBase64: toBase64(model.encodeXlsx()),
            }),
      };
    };
    return () => {
      controls.save = undefined;
      controls.highlight = undefined;
      controls.freeze = undefined;
    };
  });
  useEffect(() => {
    viewport.current
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [index, pos]);
  if (degraded) {
    if (!page)
      return (
        <p role="status" className="m-auto">
          正在以只读窗口载入大型工作簿…
        </p>
      );
    return (
      <>
        <div className="flex flex-wrap items-center gap-2 border-b bg-dialog px-4 py-2 text-body-sm">
          <Table2 className="size-4 text-primary" />
          <span>大型工作簿只读</span>
          {page.stopped && (
            <span role="status" className="text-muted-foreground">
              解析已停止（{page.reason ?? "超预算"}），原件仍可按下载权限导出。
            </span>
          )}
          {ticket.canDownload && callbacks.onExport && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                void blob
                  .arrayBuffer()
                  .then((data) => callbacks.onExport?.(new Blob([data]), ticket.fileName))
                  .catch(fail)
              }
            >
              导出原件
            </Button>
          )}
          {(page.names ?? []).map((name, i) => (
            <Button
              key={name}
              size="sm"
              variant={i === (page.sheet ?? windowSheet) ? "default" : "secondary"}
              onClick={() => {
                setWindowSheet(i);
                setWindowRow(0);
                requestWindow(i, 0);
              }}
            >
              {name}
            </Button>
          ))}
          <Button
            size="sm"
            variant="secondary"
            disabled={windowRow <= 0}
            onClick={() => {
              const next = Math.max(0, windowRow - block);
              setWindowRow(next);
              requestWindow(page.sheet ?? windowSheet, next);
            }}
          >
            上一页
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={windowRow + block >= (page.totalRows ?? 0)}
            onClick={() => {
              const next = windowRow + block;
              setWindowRow(next);
              requestWindow(page.sheet ?? windowSheet, next);
            }}
          >
            下一页
          </Button>
          <span className="text-muted-foreground">
            {Math.min((page.totalRows ?? 0) - windowRow, block)}/{page.totalRows ?? 0} 行 ·{" "}
            {page.totalCols ?? 0} 列
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-separate border-spacing-0 text-body-sm">
            <tbody>
              {(page.cells ?? []).map((row, r) => (
                <tr key={r}>
                  {row.map((value, c) => (
                    <td key={c} className="border-e border-b px-2 py-1">
                      {visibleLabel(value)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  }
  if (!model || !sheet || !grid)
    return (
      <p role="status" className="m-auto">
        正在载入工作簿…
      </p>
    );
  const rowStart = Math.floor(r / block) * block,
    colStart = Math.floor(c / width) * width;
  const rowCount = Math.min(1048576, Math.max(sheet.rows, block)),
    colCount = Math.min(16384, Math.max(sheet.cols, width));
  const rows = [
    ...Array.from({ length: sheet.freezeRows }, (_, n) => n),
    ...indices(rowCount, rowStart, sheet.freezeRows, block),
  ];
  const cols = [
    ...Array.from({ length: sheet.freezeCols }, (_, n) => n),
    ...indices(colCount, colStart, sheet.freezeCols, width),
  ];
  const area = range(selection);
  const notes = new Map(sheet.notes);
  for (const note of annotations) {
    if (note.anchor.kind === "sheet_range" && note.anchor.sheetName === sheet.name) {
      const location = note.anchor.a1Range.split(":")[0]!;
      notes.set(location, [notes.get(location), annotationText(note)].filter(Boolean).join("\n"));
    }
  }
  function movePage(column: number, delta: number) {
    focus(
      index,
      address(column ? { r, c: colStart + width * delta } : { r: rowStart + block * delta, c }),
    );
  }
  const activeFilter = sheet.filter;
  function applyFilter(value?: string) {
    if (!sheet || !writable) return;
    sheet.filter = value ? { column: c, value } : undefined;
    sheet.filterDirty = true;
    filter(false);
    changed();
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-1 border-b bg-dialog px-3 py-2 text-body-sm">
        <Table2 className="me-1 size-4 text-primary" />
        <span className="me-3 font-medium">{csv ? "CSV" : "工作簿"}</span>
        {!csv && (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={!writable}
              aria-pressed={filtering || !!activeFilter}
              onClick={() => filter(!filtering)}
            >
              <Filter />
              筛选{activeFilter ? ` · ${visibleLabel(activeFilter.value)}` : ""}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!writable}
              aria-pressed={!!sheet.freezeRows}
              onClick={() => {
                model.freeze(index, true);
                changed();
              }}
            >
              <Rows2 />
              {sheet.freezeRows ? "取消冻结行" : "冻结首行"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!writable}
              aria-pressed={!!sheet.freezeCols}
              onClick={() => {
                model.freeze(index, false);
                changed();
              }}
            >
              <Columns2 />
              {sheet.freezeCols ? "取消冻结列" : "冻结首列"}
            </Button>
          </>
        )}
        {csv && model.text && (
          <>
            <span className="text-label text-muted-foreground">
              UTF-8 ·{" "}
              {model.text.delimiter === "\t"
                ? "制表符"
                : model.text.delimiter === ";"
                  ? "分号"
                  : "逗号"}{" "}
              · 单表，保留多表和批注请转存 XLSX
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={!writable}
              onClick={() => {
                mode(!formulas);
                changed();
              }}
            >
              {formulas ? "保存公式文本" : "仅保存计算值"}
            </Button>
            {ticket.canDownload && callbacks.onExport && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  void callbacks
                    .onExport?.(
                      new Blob([new Uint8Array(model.encodeXlsx(notes))]),
                      ticket.fileName.replace(/\.csv$/i, ".xlsx"),
                    )
                    .catch(fail)
                }
              >
                转存 XLSX
              </Button>
            )}
          </>
        )}
        <span className="ms-auto flex items-center gap-1 text-label text-muted-foreground">
          <MessageSquare className="size-4" />
          {notes.size} 条批注
        </span>
      </div>
      {filtering && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 text-body-sm">
          <span>{letter(c)} 列</span>
          <Button size="xs" variant="ghost" onClick={() => applyFilter()}>
            清除筛选
          </Button>
          {[
            ...new Set(
              Object.entries(grid)
                .filter(([n]) => n !== "0")
                .map(([, row]) => String(row[c]?.v ?? ""))
                .filter(Boolean),
            ),
          ]
            .slice(0, 18)
            .map((v) => (
              <Button size="xs" variant="secondary" key={v} onClick={() => applyFilter(v)}>
                {visibleLabel(v)}
              </Button>
            ))}
        </div>
      )}
      <div className="flex items-center gap-3 border-b bg-background px-4 py-1 text-body-sm">
        <span className="min-w-12 font-mono font-medium text-primary">{selection}</span>
        <Sigma className="size-4 text-muted-foreground" />
        <Input
          ref={field}
          size="sm"
          className="flex-1 border-none bg-transparent font-mono shadow-none"
          readOnly={!writable}
          aria-label="单元格值或公式"
          value={draft ?? raw}
          onChange={(e) => {
            change(e.target.value);
            callbacks.onDirtyChange(dirty || e.target.value !== raw);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              field.current?.blur();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              callbacks.onDirtyChange(dirty);
              change(undefined);
            }
          }}
        />
        {draft !== undefined && (
          <Button size="icon-sm" variant="ghost" aria-label="确认修改" onClick={commit}>
            <Check />
          </Button>
        )}
      </div>
      {notes.has(pos) && (
        <div className="flex gap-2 bg-primary/10 px-4 py-2 text-body-sm">
          <MessageSquare className="size-4" />
          {visibleLabel(notes.get(pos)!)}
        </div>
      )}
      <div ref={viewport} className="min-h-0 flex-1 overflow-auto overscroll-contain bg-background">
        <table
          className="w-full table-fixed border-separate border-spacing-0 text-body-sm tabular-nums"
          style={{ width: 56 + cols.length * 152 }}
        >
          <thead className="sticky top-0 z-30 bg-card text-label text-muted-foreground">
            <tr>
              <th
                className="sticky start-0 z-30 h-8 w-14 border-e border-b bg-card"
                aria-label="行号"
              />
              {cols.map((col) => (
                <th
                  key={col}
                  className="h-8 w-38 border-e border-b aria-selected:bg-primary/10 aria-selected:text-primary"
                  aria-selected={col === c}
                >
                  {letter(col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(
                (row) =>
                  !activeFilter ||
                  row === 0 ||
                  String(grid[row]?.[activeFilter.column]?.v ?? "") === activeFilter.value,
              )
              .map((row) => (
                <tr
                  key={row}
                  className={row < sheet.freezeRows ? "sticky z-20 bg-dialog" : "bg-background"}
                  style={row < sheet.freezeRows ? { top: 32 + row * 36 } : undefined}
                >
                  <th
                    className="sticky start-0 z-10 h-9 border-e border-b bg-card text-label font-normal text-muted-foreground aria-selected:text-primary"
                    aria-selected={row === r}
                  >
                    {row + 1}
                  </th>
                  {cols.map((col) => {
                    const key = address({ r: row, c: col });
                    const data = grid[row]?.[col];
                    const highlighted =
                      row >= area.s.r && row <= area.e.r && col >= area.s.c && col <= area.e.c;
                    return (
                      <td
                        key={col}
                        className={
                          "h-9 border-e border-b p-0 " +
                          (col < sheet.freezeCols ? "sticky z-[5] bg-dialog " : "") +
                          (row === 0 ? "bg-card font-medium " : "")
                        }
                        style={col < sheet.freezeCols ? { left: 56 + col * 152 } : undefined}
                      >
                        <button
                          type="button"
                          aria-label={key}
                          aria-current={pos === key}
                          tabIndex={pos === key ? 0 : -1}
                          className={
                            "relative block size-full truncate px-3 hover:bg-accent aria-current:ring-2 aria-current:ring-inset aria-current:ring-primary " +
                            (highlighted ? "bg-primary/10 " : "") +
                            (typeof data?.v === "number" ? "text-end" : "text-start")
                          }
                          onClick={(event) =>
                            focus(
                              index,
                              key,
                              event.shiftKey
                                ? utils.encode_range({
                                    s: { r: Math.min(r, row), c: Math.min(c, col) },
                                    e: { r: Math.max(r, row), c: Math.max(c, col) },
                                  })
                                : key,
                            )
                          }
                          onDoubleClick={() => field.current?.select()}
                          onKeyDown={(event) => {
                            const delta: Record<string, [number, number]> = {
                              ArrowDown: [1, 0],
                              ArrowUp: [-1, 0],
                              ArrowLeft: [0, -1],
                              ArrowRight: [0, 1],
                            };
                            const move = delta[event.key];
                            if (move) {
                              event.preventDefault();
                              const next = address({
                                r: Math.max(0, Math.min(rowCount - 1, r + move[0])),
                                c: Math.max(0, Math.min(colCount - 1, c + move[1])),
                              });
                              focus(index, next);
                              requestAnimationFrame(() =>
                                viewport.current
                                  ?.querySelector<HTMLButtonElement>('[aria-current="true"]')
                                  ?.focus(),
                              );
                            } else if (event.key === "Enter" || event.key === "F2") {
                              event.preventDefault();
                              field.current?.select();
                            } else if (
                              writable &&
                              event.key.length === 1 &&
                              !event.ctrlKey &&
                              !event.metaKey
                            ) {
                              event.preventDefault();
                              change(event.key);
                              callbacks.onDirtyChange(true);
                              field.current?.focus();
                            }
                          }}
                        >
                          {visibleLabel(String(data?.v ?? ""))}
                          {notes.has(key) && (
                            <span
                              className="absolute end-1 top-1 size-1.5 rounded-full bg-primary"
                              title={visibleLabel(notes.get(key)!)}
                            />
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <footer className="flex shrink-0 items-center gap-1 overflow-auto border-t bg-dialog px-3 py-2 text-label">
        {model.sheets.map((s, i) => (
          <Button
            key={s.name}
            variant="ghost"
            size="sm"
            aria-pressed={index === i}
            className="aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() => {
              filter(false);
              focus(i, "A1");
            }}
          >
            {visibleLabel(s.name)}
          </Button>
        ))}
        <span className="ms-auto shrink-0 px-3 text-muted-foreground">
          {sheet.rows} 行 · {sheet.cols} 列
        </span>
        {[
          [rowStart, block, rowCount, "行"],
          [colStart, width, colCount, "列"],
        ].map(
          ([start, step, total, label], i) =>
            Number(total) > Number(step) && (
              <div key={label} className="flex items-center">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`上一组${label}`}
                  disabled={!start}
                  onClick={() => movePage(i, -1)}
                >
                  <ChevronLeft />
                </Button>
                {Number(start) + 1}–{Math.min(Number(start) + Number(step), Number(total))} {label}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`下一组${label}`}
                  disabled={Number(start) + Number(step) >= Number(total)}
                  onClick={() => movePage(i, 1)}
                >
                  <ChevronRight />
                </Button>
              </div>
            ),
        )}
      </footer>
    </>
  );
}
