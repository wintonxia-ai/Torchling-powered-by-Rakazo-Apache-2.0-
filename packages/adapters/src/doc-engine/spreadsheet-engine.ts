import * as XLSX from "@e965/xlsx";
import { cellRange, sheetCell } from "@rakazo/contracts";
import { requireDoc } from "@rakazo/db/doc-engine";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { inspectContent } from "./content-inspector.js";

export type Cell = ReturnType<typeof sheetCell.parse>;
export type SheetChange = { range: string; rows: Cell[][]; csvMode?: "formula_text" | "values" };
function region(range: string) {
  const [name, ref] = cellRange.parse(range).split("!");
  requireDoc(name && ref, "INVALID_RANGE", 400);
  const { s, e } = XLSX.utils.decode_range(ref);
  requireDoc(
    s.c <= e.c &&
      s.r <= e.r &&
      e.c < 16384 &&
      e.r < 1048576 &&
      (e.r - s.r + 1) * (e.c - s.c + 1) <= 10000,
    "INVALID_RANGE",
    400,
  );
  return { name, s, e };
}
function validate(change: SheetChange) {
  const box = region(change.range);
  requireDoc(
    change.rows.length === box.e.r - box.s.r + 1 &&
      change.rows.every((row) => row.length === box.e.c - box.s.c + 1),
    "RANGE_SHAPE",
    400,
  );
  for (const row of change.rows)
    for (const cell of row) {
      sheetCell.parse(cell);
      requireDoc(
        !cell.formula ||
          !/(?:\[|https?:|\||\b(?:WEBSERVICE|HYPERLINK|RTD|DDE)\s*\()/i.test(cell.formula),
        "UNSAFE_FORMULA",
        415,
      );
    }
  return box;
}
function csv(bytes: Buffer) {
  const text = bytes.toString("utf8");
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const source = text.slice(bom.length);
  const newline = source.match(/\r\n|\n|\r/)?.[0] ?? "\r\n";
  const separator = source.match(/^(?:"(?:[^"]|"")*"|[^",;\t\r\n])*([,;\t])/u)?.[1] ?? ",";
  const rows: string[][] = [];
  let quoted = false,
    closed = false,
    value = "",
    row: string[] = [],
    count = 0;
  function field() {
    requireDoc(++count <= 1000000, "SHEET_TOO_LARGE", 413);
    row.push(value);
    value = "";
    closed = false;
  }
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) {
      if (ch !== '"') value += ch;
      else if (source[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === separator) field();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[i + 1] === "\n") i++;
      field();
      rows.push(row);
      row = [];
    } else if (ch === '"' && !value && !closed) quoted = true;
    else {
      requireDoc(!closed && ch !== '"', "INVALID_CSV", 400);
      value += ch;
    }
  }
  requireDoc(!quoted, "INVALID_CSV", 400);
  const ends = /[\r\n]$/.test(source);
  if (!ends) {
    field();
    rows.push(row);
  }
  return { rows, bom, separator, newline, ends };
}
function csvSheet(bytes: Buffer, range: string, change?: SheetChange) {
  const { name, s, e } = change ? validate(change) : region(range);
  const c = csv(bytes);
  requireDoc(name === "Sheet1", "CSV_REQUIRES_XLSX", 409);
  if (change) {
    requireDoc((e.r + 1) * (e.c + 1) <= 1000000, "SHEET_TOO_LARGE", 413);
    for (const [i, row] of change.rows.entries()) {
      while (c.rows.length <= s.r + i) c.rows.push([]);
      const values = c.rows[s.r + i];
      requireDoc(values);
      for (const [j, cell] of row.entries()) {
        requireDoc(
          cell.comment === undefined &&
            (!cell.formula || change.csvMode) &&
            !(cell.formula && change.csvMode === "values" && cell.value === null),
          "CSV_REQUIRES_XLSX",
          409,
        );
        while (values.length < s.c + j) values.push("");
        values[s.c + j] =
          cell.formula && change.csvMode === "formula_text"
            ? `=${cell.formula.replace(/^=/, "")}`
            : String(cell.value ?? "");
      }
    }
    const quote = (v: string) =>
      v.includes(c.separator) || /["\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
    const result = Buffer.from(
      c.bom +
        c.rows.map((row) => row.map(quote).join(c.separator)).join(c.newline) +
        (c.ends ? c.newline : ""),
    );
    inspectContent("sheet.csv", result);
    return result;
  }
  return {
    sheetNames: ["Sheet1"],
    range,
    separator: c.separator,
    encoding: "utf-8",
    rows: Array.from({ length: e.r - s.r + 1 }, (_, r) =>
      Array.from({ length: e.c - s.c + 1 }, (_, col) => ({
        value: c.rows[s.r + r]?.[s.c + col] ?? null,
      })),
    ),
  };
}
function xml(value: string) {
  requireDoc(
    !/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value),
    "INVALID_XML_TEXT",
    400,
  );
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\r", "&#13;");
}
function open(bytes: Buffer) {
  inspectContent("sheet.xlsx", bytes);
  return XLSX.read(bytes, {
    type: "buffer",
    cellFormula: true,
    cellText: false,
    cellHTML: false,
    bookVBA: false,
  });
}
function sheetPath(files: Record<string, Uint8Array>, index: number) {
  const sheet = Array.from(
    strFromU8(files["xl/workbook.xml"] ?? new Uint8Array()).matchAll(/<sheet\s[^>]*>/g),
  )[index]?.[0];
  const id = sheet?.match(/\br:id="([^"]+)"/)?.[1];
  const rels = strFromU8(files["xl/_rels/workbook.xml.rels"] ?? new Uint8Array());
  const path = Array.from(rels.matchAll(/<Relationship\s[^>]*>/g))
    .find((m) => m[0].includes(`Id="${id}"`))?.[0]
    .match(/\bTarget="([^"]+)"/)?.[1];
  requireDoc(
    path && /^(?:\/xl\/)?worksheets\/[\w.-]+\.xml$/.test(path),
    "UNSUPPORTED_SHEET_LAYOUT",
    409,
  );
  return path.startsWith("/") ? path.slice(1) : `xl/${path}`;
}
function getSheet(book: XLSX.WorkBook, name: string) {
  const sheet = book.Sheets[name];
  requireDoc(sheet && book.SheetNames.includes(name), "SHEET_NOT_FOUND", 400);
  return sheet;
}
function view(bytes: Buffer, range: string) {
  const { name, s, e } = region(range);
  const book = open(bytes),
    sheet = getSheet(book, name);
  const files = unzipSync(bytes);
  const raw = strFromU8(files[sheetPath(files, book.SheetNames.indexOf(name))] ?? new Uint8Array());
  const pane = raw.match(/<pane\s[^>]*state="frozen(?:Split)?"[^>]*>/)?.[0];
  const freeze = {
    rows: Number(pane?.match(/ySplit="(\d+)"/)?.[1] ?? 0),
    columns: Number(pane?.match(/xSplit="(\d+)"/)?.[1] ?? 0),
  };
  return {
    sheetNames: book.SheetNames,
    range,
    freeze,
    autoFilter: sheet["!autofilter"]?.ref,
    rows: Array.from({ length: e.r - s.r + 1 }, (_, r) =>
      Array.from({ length: e.c - s.c + 1 }, (_, c) => {
        const cell: XLSX.CellObject | undefined =
          sheet[XLSX.utils.encode_cell({ r: s.r + r, c: s.c + c })];
        return {
          value: cell?.v ?? null,
          formula: cell?.f,
          comment: cell?.c?.map((v) => v.t).join("\n"),
        };
      }),
    ),
  };
}
// Replace only addressed cells. Rewriting the entire book via a general workbook writer
// would silently drop panes, comments, drawings and unsupported extension parts.
function changeXlsx(bytes: Buffer, change: SheetChange) {
  const { name, s, e } = validate(change);
  const book = open(bytes),
    sheet = getSheet(book, name);
  const files = unzipSync(bytes),
    path = sheetPath(files, book.SheetNames.indexOf(name));
  let raw = strFromU8(files[path] ?? new Uint8Array());
  requireDoc(
    raw.includes("<sheetData>") && !/<(?:sheetProtection|f\b[^>]*\bt="(?:shared|array)")/.test(raw),
    "UNSUPPORTED_SHEET_LAYOUT",
    409,
  );
  for (const [i, row] of change.rows.entries()) {
    const n = s.r + i + 1;
    const rowPattern = new RegExp(`<row\\b(?=[^>]*\\br="${n}")[^>]*?(?:/>|>[\\s\\S]*?</row>)`);
    const existing = raw.match(rowPattern)?.[0];
    let line = existing ?? `<row r="${n}"></row>`;
    if (line.endsWith("/>")) line = `${line.slice(0, -2)}></row>`;
    for (const [j, cell] of row.entries()) {
      const address = XLSX.utils.encode_cell({ c: s.c + j, r: n - 1 });
      const match = new RegExp(`<c\\b(?=[^>]*\\br="${address}")[^>]*?(?:/>|>[\\s\\S]*?</c>)`);
      const old = line.match(match)?.[0];
      const style = old?.match(/\bs="\d+"/)?.[0];
      const attrs = ` r="${address}"${style ? ` ${style}` : ""}`;
      const v = cell.value;
      const value = cell.formula
        ? `><f>${xml(cell.formula.replace(/^=/, ""))}</f>`
        : typeof v === "string"
          ? ` t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is>`
          : typeof v === "boolean"
            ? ` t="b"><v>${Number(v)}</v>`
            : v === null
              ? ">"
              : `><v>${v}</v>`;
      const next = `<c${attrs}${value}</c>`;
      if (old) line = line.replace(match, () => next);
      else {
        const pos =
          Array.from(line.matchAll(/<c\b[^>]*\br="([A-Z]+)\d+"/g)).find(
            (m) => XLSX.utils.decode_col(m[1] ?? "A") > s.c + j,
          )?.index ?? line.indexOf("</row>");
        line = line.slice(0, pos) + next + line.slice(pos);
      }
      if (cell.comment !== undefined) {
        const relPath = path.replace(/([^/]+)$/, "_rels/$1.rels");
        const rel = strFromU8(files[relPath] ?? new Uint8Array());
        const commentPath = rel.match(
          /<Relationship\s(?=[^>]*\/comments")[^>]*Target="(?:\.\.\/|\/xl\/)?(comments[^"]+\.xml)"/,
        )?.[1];
        const key = `xl/${commentPath}`,
          entry = files[key];
        requireDoc(
          entry && sheet[address]?.c?.length === 1 && cell.comment !== null,
          "COMMENT_REQUIRES_NATIVE_EDITOR",
          409,
        );
        const re = new RegExp(`(<comment\\b[^>]*\\bref="${address}"[^>]*>)[\\s\\S]*?</comment>`);
        const content = strFromU8(entry);
        requireDoc(re.test(content), "UNSUPPORTED_COMMENT", 409);
        files[key] = strToU8(
          content.replace(
            re,
            (_, start) => `${start}<text><t>${xml(cell.comment ?? "")}</t></text></comment>`,
          ),
        );
      }
    }
    if (existing) raw = raw.replace(rowPattern, () => line);
    else {
      const pos =
        Array.from(raw.matchAll(/<row\b[^>]*\br="(\d+)"/g)).find((m) => Number(m[1]) > n)?.index ??
        raw.indexOf("</sheetData>");
      raw = raw.slice(0, pos) + line + raw.slice(pos);
    }
  }
  const bounds = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
  const dim = XLSX.utils.encode_range({
    s: { r: Math.min(bounds.s.r, s.r), c: Math.min(bounds.s.c, s.c) },
    e: { r: Math.max(bounds.e.r, e.r), c: Math.max(bounds.e.c, e.c) },
  });
  files[path] = strToU8(raw.replace(/<dimension\s+ref="[^"]+"/, `<dimension ref="${dim}"`));
  const wb = strFromU8(files["xl/workbook.xml"] ?? new Uint8Array());
  const recalc = '<calcPr calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/>';
  files["xl/workbook.xml"] = strToU8(
    wb.includes("<calcPr")
      ? wb.replace(/<calcPr\b[^>]*\/>/, recalc)
      : wb.replace("</workbook>", `${recalc}</workbook>`),
  );
  const result = Buffer.from(zipSync(files));
  const reopened = view(result, change.range);
  requireDoc(
    JSON.stringify(reopened.sheetNames) === JSON.stringify(book.SheetNames) &&
      change.rows.every((row, i) =>
        row.every((v, j) => {
          const got = reopened.rows[i]?.[j];
          return (
            got &&
            (v.formula ? got.formula === v.formula.replace(/^=/, "") : got.value === v.value) &&
            (v.comment === undefined || got.comment === v.comment)
          );
        }),
      ),
    "SHEET_ROUNDTRIP_FAILED",
    409,
  );
  return result;
}
// Worker-side entry points. Host routes only use the sandbox RPC.
export function readSheetRange(format: "xlsx" | "csv", bytes: Buffer, range: string) {
  if (format === "xlsx") return view(bytes, range);
  inspectContent("sheet.csv", bytes);
  return csvSheet(bytes, range);
}
export function patchSheetRange(
  format: "xlsx" | "csv",
  bytes: Buffer,
  change: SheetChange,
): Buffer {
  if (format === "xlsx") return changeXlsx(bytes, change);
  inspectContent("sheet.csv", bytes);
  const result = csvSheet(bytes, change.range, change);
  requireDoc(Buffer.isBuffer(result));
  return result;
}
