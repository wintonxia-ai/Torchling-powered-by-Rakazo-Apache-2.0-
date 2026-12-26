import { inflateRawSync } from "node:zlib";
import * as XLSX from "@e965/xlsx";

export const MAX_XLSX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_XLSX_EXPANDED_BYTES = 16 * 1024 * 1024;
const MAX_XLSX_SHEET_ROWS = 20_000;
const MAX_XLSX_CELLS = 100_000;
const MAX_EVAL_STEPS = 200_000;
const MAX_RANGE_CELLS = 50_000;

const utf8Fatal = new TextDecoder("utf-8", { fatal: true });
const decodeUtf8 = (b: Uint8Array) => utf8Fatal.decode(b);

function rejectWorkbook(): never {
  throw new Error("格式不支持、含外部引用或超出解析上限");
}

const DANGEROUS_FORMULA_RE = /(?:\[|\b(?:HYPERLINK|WEBSERVICE|DDE|RTD|CALL|REGISTER|EXEC)\s*\()/i;

const RELATIONSHIP_TAG_RE = /<Relationship\b[^>]*>/gi;
const EXTERNAL_MODE_RE = /\bTargetMode\s*=\s*["']External["']/i;
const HYPERLINK_REL_TYPE_RE =
  /\bType\s*=\s*["']http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships\/hyperlink["']/i;
const SAFE_HYPERLINK_TARGET_RE = /\bTarget\s*=\s*["'](?:https?:\/\/|mailto:)[^"'\s<>]{1,2048}["']/i;

function hasForbiddenExternalRelationship(xml: string): boolean {
  const tags = xml.match(RELATIONSHIP_TAG_RE);
  if (!tags) return EXTERNAL_MODE_RE.test(xml);
  for (const tag of tags) {
    if (!EXTERNAL_MODE_RE.test(tag)) continue;
    // Strip harmless cell hyperlinks (http/https/mailto) later during parsing,
    // while strictly blocking all other external targets (externalLinks, OLE, templates, file://, smb://, etc.).
    if (HYPERLINK_REL_TYPE_RE.test(tag) && SAFE_HYPERLINK_TARGET_RE.test(tag)) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Inspect ZIP central directory, bound actual decompression against zip bombs,
 * and hard-block VBA/macros, external references, XXE, WEBSERVICE/DDE/HYPERLINK formulas.
 */
export function inspectWorkbook(bytes: Uint8Array): void {
  if (!bytes.byteLength || bytes.byteLength > MAX_XLSX_FILE_BYTES) rejectWorkbook();
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = b.length - 22;
  for (; end >= Math.max(0, b.length - 65557); end--) {
    if (b.readUInt32LE(end) === 0x06054b50 && end + 22 + b.readUInt16LE(end + 20) === b.length) {
      break;
    }
  }
  if (
    end < Math.max(0, b.length - 65557) ||
    b.readUInt32LE(end) !== 0x06054b50 ||
    b.readUInt16LE(end + 4) ||
    b.readUInt16LE(end + 6)
  ) {
    rejectWorkbook();
  }
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  let remaining = MAX_XLSX_EXPANDED_BYTES;
  if (!count || count > 512 || at + b.readUInt32LE(end + 12) !== end) rejectWorkbook();

  const names = new Set<string>();
  for (let i = 0; i < count; i++) {
    if (b.readUInt32LE(at) !== 0x02014b50) rejectWorkbook();
    const offset = b.readUInt32LE(at + 42);
    const method = b.readUInt16LE(at + 10);
    const size = b.readUInt32LE(at + 20);
    const expected = b.readUInt32LE(at + 24);
    const nameLen = b.readUInt16LE(at + 28);
    const name = decodeUtf8(b.subarray(at + 46, at + 46 + nameLen));
    if (
      names.has(name) ||
      /vba|macro|externalLinks|embeddings|connections\.xml|\.bin$|\.\./i.test(name) ||
      b.readUInt16LE(at + 8) & 1 ||
      b.readUInt32LE(offset) !== 0x04034b50 ||
      method !== b.readUInt16LE(offset + 8) ||
      decodeUtf8(b.subarray(offset + 30, offset + 30 + b.readUInt16LE(offset + 26))) !== name ||
      (b.readUInt16LE(offset + 6) & 1) !== 0 ||
      (!(b.readUInt16LE(offset + 6) & 8) &&
        (b.readUInt32LE(offset + 18) !== size || b.readUInt32LE(offset + 22) !== expected)) ||
      expected > remaining ||
      ![0, 8].includes(method)
    ) {
      rejectWorkbook();
    }
    names.add(name);
    const first = offset + 30 + b.readUInt16LE(offset + 26) + b.readUInt16LE(offset + 28);
    if (first + size > b.readUInt32LE(end + 16)) rejectWorkbook();
    const slice = b.subarray(first, first + size);
    const value =
      method === 0 ? slice : inflateRawSync(slice, { maxOutputLength: Math.max(1, expected) });
    if (value.length !== expected) rejectWorkbook();
    remaining -= value.length;
    if (/\.(?:xml|rels)$/i.test(name)) {
      const xml = decodeUtf8(value);
      if (
        /<!DOCTYPE|<!ENTITY|<Override[^>]*macroEnabled/i.test(xml) ||
        /<f\b[^>]*>[^<]*(?:\[|\b(?:HYPERLINK|WEBSERVICE|DDE|RTD|CALL|REGISTER)\b)/i.test(xml)
      ) {
        rejectWorkbook();
      }
      if (/\.rels$/i.test(name) && hasForbiddenExternalRelationship(xml)) {
        rejectWorkbook();
      }
    }
    at += 46 + nameLen + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  if (at !== end || !names.has("xl/workbook.xml")) rejectWorkbook();
}

type CellScalar = number | string | boolean | null;

type RawCell = {
  v?: unknown;
  f?: string;
  w?: string;
  t?: string;
  l?: unknown;
};

function colLettersToIndex(col: string): number {
  let result = 0;
  for (let i = 0; i < col.length; i++) {
    result = result * 26 + (col.charCodeAt(i) - 64);
  }
  return result - 1; // 0-based
}

function colIndexToLetters(index: number): string {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function parseCellRef(ref: string): { col: number; row: number; colStr: string } | null {
  const m = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/i.exec(ref);
  if (!m) return null;
  const colStr = m[1]!.toUpperCase();
  const row = Number(m[2]);
  const col = colLettersToIndex(colStr);
  if (col < 0 || row < 1 || row > MAX_XLSX_SHEET_ROWS + 1) return null;
  return { col, row, colStr };
}

function normalizeFloat(n: number): number {
  if (!Number.isFinite(n)) return n;
  if (Object.is(n, -0)) return 0;
  return Number(n.toPrecision(12));
}

function excelRound(value: number, digits: number): number {
  const d = Math.trunc(digits);
  const factor = 10 ** d;
  if (!Number.isFinite(factor) || factor === 0) return 0;
  const scaled = value * factor;
  const rounded = scaled >= 0 ? Math.floor(scaled + 0.5) : Math.ceil(scaled - 0.5);
  return normalizeFloat(rounded / factor);
}

type Token =
  | { kind: "num"; value: number }
  | { kind: "str"; value: string }
  | { kind: "ident"; value: string }
  | { kind: "sheetRef"; sheet: string; ref: string }
  | { kind: "op"; value: string }
  | { kind: "lparen" }
  | { kind: "rparen" }
  | { kind: "comma" }
  | { kind: "colon" };

function tokenizeFormula(formula: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const src = formula.trim().replace(/^=/, "");
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      i++;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      i++;
      continue;
    }
    if (ch === ",") {
      tokens.push({ kind: "comma" });
      i++;
      continue;
    }
    if (ch === ":") {
      tokens.push({ kind: "colon" });
      i++;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === "<=" || two === ">=" || two === "<>") {
      tokens.push({ kind: "op", value: two });
      i += 2;
      continue;
    }
    if ("+-*/^&=<>".includes(ch) || ch === "%") {
      tokens.push({ kind: "op", value: ch });
      i++;
      continue;
    }
    if (ch === '"') {
      let str = "";
      i++;
      while (i < src.length) {
        if (src[i] === '"') {
          if (src[i + 1] === '"') {
            str += '"';
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          str += src[i]!;
          i++;
        }
      }
      tokens.push({ kind: "str", value: str });
      continue;
    }
    if (ch === "'") {
      // Quoted sheet reference: 'Sheet Name'!A1
      let sheet = "";
      i++;
      while (i < src.length) {
        if (src[i] === "'") {
          if (src[i + 1] === "'") {
            sheet += "'";
            i += 2;
          } else {
            i++;
            break;
          }
        } else {
          sheet += src[i]!;
          i++;
        }
      }
      if (src[i] !== "!") throw new Error("UNSUPPORTED_FORMULA");
      i++;
      const refMatch = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}/i.exec(src.slice(i));
      if (!refMatch) throw new Error("UNSUPPORTED_FORMULA");
      i += refMatch[0].length;
      tokens.push({ kind: "sheetRef", sheet, ref: refMatch[0].replace(/\$/g, "").toUpperCase() });
      continue;
    }
    if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < src.length && /\d/.test(src[i + 1]!))) {
      const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) throw new Error("UNSUPPORTED_FORMULA");
      tokens.push({ kind: "num", value: Number(m[0]) });
      i += m[0].length;
      continue;
    }
    const idMatch = /^(?:\$?[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_.$\u0080-\uFFFF]*)/.exec(src.slice(i));
    if (idMatch) {
      const ident = idMatch[0];
      i += ident.length;
      if (src[i] === "!") {
        i++;
        const refMatch = /^\$?[A-Z]{1,3}\$?[1-9]\d{0,6}/i.exec(src.slice(i));
        if (!refMatch) throw new Error("UNSUPPORTED_FORMULA");
        i += refMatch[0].length;
        tokens.push({
          kind: "sheetRef",
          sheet: ident,
          ref: refMatch[0].replace(/\$/g, "").toUpperCase(),
        });
      } else {
        tokens.push({ kind: "ident", value: ident });
      }
      continue;
    }
    throw new Error("UNSUPPORTED_FORMULA");
  }
  return tokens;
}

type EvalArg =
  | { kind: "scalar"; value: CellScalar }
  | {
      kind: "range";
      sheet: string;
      startCol: number;
      startRow: number;
      endCol: number;
      endRow: number;
    };

// Each bit is a reachable pattern position. Excel criteria are bounded, so one
// scan handles even alternating stars/literals without regex backtracking.
function wildcardMatcher(pattern: string) {
  const chars = Array.from(pattern.toLowerCase().replace(/\*+/g, "*"));
  if (chars.length > 255) throw new Error("UNSUPPORTED_FORMULA");
  let stars = 0n,
    any = 0n;
  const literals = new Map<string, bigint>();
  for (const [index, ch] of chars.entries()) {
    const bit = 1n << BigInt(index);
    if (ch === "*") stars |= bit;
    else if (ch === "?") any |= bit;
    else literals.set(ch, (literals.get(ch) ?? 0n) | bit);
  }
  const end = 1n << BigInt(chars.length);
  return (value: string) => {
    let state = 1n | ((1n & stars) << 1n);
    for (const ch of value.toLowerCase()) {
      const consumed = state & (any | (literals.get(ch) ?? 0n));
      state = (state & stars) | (consumed << 1n);
      state |= (state & stars) << 1n;
      if (!state) return false;
    }
    return !!(state & end);
  };
}

function sameShape(left: EvalArg, right: EvalArg) {
  if (left.kind === "scalar" || right.kind === "scalar") return left.kind === right.kind;
  return (
    left.endRow - left.startRow === right.endRow - right.startRow &&
    left.endCol - left.startCol === right.endCol - right.startCol
  );
}

class FormulaEvaluator {
  private readonly cache = new Map<string, CellScalar>();
  private readonly visiting = new Set<string>();
  private steps = 0;

  constructor(private readonly book: XLSX.WorkBook) {}

  private tick(): void {
    this.steps++;
    if (this.steps > MAX_EVAL_STEPS) {
      throw new Error("FORMULA_BUDGET_EXCEEDED");
    }
  }

  getCellValue(sheetName: string, cellRef: string): CellScalar {
    const normalized = cellRef.replace(/\$/g, "").toUpperCase();
    const key = `${sheetName}!${normalized}`;
    if (this.cache.has(key)) return this.cache.get(key)!;
    if (this.visiting.has(key)) throw new Error("FORMULA_CYCLE");

    const sheet = this.book.Sheets[sheetName];
    if (!sheet) return null;
    const raw = sheet[normalized] as RawCell | undefined;
    if (!raw) return null;

    if (raw.f) {
      if (DANGEROUS_FORMULA_RE.test(raw.f)) rejectWorkbook();
      if (raw.v !== undefined && raw.v !== null && raw.v !== "") {
        const cached = this.coerceRawValue(raw.v);
        this.cache.set(key, cached);
        return cached;
      }
      this.visiting.add(key);
      try {
        const val = this.evaluate(sheetName, raw.f);
        this.cache.set(key, val);
        return val;
      } finally {
        this.visiting.delete(key);
      }
    }

    const val = this.coerceRawValue(raw.v);
    this.cache.set(key, val);
    return val;
  }

  private coerceRawValue(v: unknown): CellScalar {
    if (v === undefined || v === null) return null;
    if (typeof v === "number") return normalizeFloat(v);
    if (typeof v === "boolean") return v;
    if (typeof v === "string") return v;
    if (v instanceof Date) return v.toISOString();
    return String(v);
  }

  evaluate(sheetName: string, formula: string): CellScalar {
    if (DANGEROUS_FORMULA_RE.test(formula)) rejectWorkbook();
    const tokens = tokenizeFormula(formula);
    if (!tokens.length) return null;
    let pos = 0;

    const peek = (): Token | undefined => tokens[pos];
    const next = (): Token | undefined => tokens[pos++];

    const toNumber = (v: CellScalar): number => {
      if (typeof v === "number") return v;
      if (typeof v === "boolean") return v ? 1 : 0;
      if (v === null || v === "") return 0;
      const n = Number(v);
      if (Number.isNaN(n)) throw new Error("VALUE_ERROR");
      return n;
    };

    const toBool = (v: CellScalar): boolean => {
      if (typeof v === "boolean") return v;
      if (typeof v === "number") return v !== 0;
      if (typeof v === "string") {
        if (v.toUpperCase() === "TRUE") return true;
        if (v.toUpperCase() === "FALSE") return false;
      }
      return Boolean(v);
    };

    const resolveScalar = (arg: EvalArg): CellScalar => {
      if (arg.kind === "scalar") return arg.value;
      return this.getCellValue(arg.sheet, `${colIndexToLetters(arg.startCol)}${arg.startRow}`);
    };

    const iterRange = (arg: EvalArg): CellScalar[] => {
      if (arg.kind === "scalar") return [arg.value];
      const rows = arg.endRow - arg.startRow + 1;
      const cols = arg.endCol - arg.startCol + 1;
      if (rows * cols > MAX_RANGE_CELLS) throw new Error("RANGE_TOO_LARGE");
      const out: CellScalar[] = [];
      for (let r = arg.startRow; r <= arg.endRow; r++) {
        for (let c = arg.startCol; c <= arg.endCol; c++) {
          this.tick();
          out.push(this.getCellValue(arg.sheet, `${colIndexToLetters(c)}${r}`));
        }
      }
      return out;
    };

    const collectNumbers = (args: EvalArg[]): number[] => {
      const nums: number[] = [];
      for (const arg of args) {
        if (arg.kind === "range") {
          for (const v of iterRange(arg)) {
            if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
          }
        } else if (typeof arg.value === "number" && Number.isFinite(arg.value)) {
          nums.push(arg.value);
        } else if (typeof arg.value === "boolean") {
          nums.push(arg.value ? 1 : 0);
        } else if (typeof arg.value === "string" && arg.value.trim() !== "") {
          const parsed = Number(arg.value);
          if (Number.isFinite(parsed)) nums.push(parsed);
        }
      }
      return nums;
    };

    const wildcards = new Map<string, ReturnType<typeof wildcardMatcher>>();
    const matchesCriteria = (cellVal: CellScalar, criteria: CellScalar): boolean => {
      if (criteria === null) return cellVal === null || cellVal === "";
      if (typeof criteria === "number") {
        return typeof cellVal === "number"
          ? Math.abs(cellVal - criteria) < 1e-12
          : cellVal !== null && cellVal !== "" && Number(cellVal) === criteria;
      }
      if (typeof criteria === "boolean") return cellVal === criteria;
      const text = String(criteria);
      const cmp = /^(<=|>=|<>|<|>|=)(.*)$/.exec(text);
      if (cmp) {
        const op = cmp[1]!;
        const rhsRaw = cmp[2]!;
        const rhsNum = rhsRaw.trim() !== "" ? Number(rhsRaw) : Number.NaN;
        if (Number.isFinite(rhsNum) && typeof cellVal === "number") {
          if (op === "=") return Math.abs(cellVal - rhsNum) < 1e-12;
          if (op === "<>") return Math.abs(cellVal - rhsNum) >= 1e-12;
          if (op === "<") return cellVal < rhsNum;
          if (op === "<=") return cellVal <= rhsNum;
          if (op === ">") return cellVal > rhsNum;
          if (op === ">=") return cellVal >= rhsNum;
        }
        const lhsStr = cellVal === null ? "" : String(cellVal).toLowerCase();
        const rhsStr = rhsRaw.toLowerCase();
        if (op === "=") return lhsStr === rhsStr;
        if (op === "<>") return lhsStr !== rhsStr;
        if (op === "<") return lhsStr < rhsStr;
        if (op === "<=") return lhsStr <= rhsStr;
        if (op === ">") return lhsStr > rhsStr;
        if (op === ">=") return lhsStr >= rhsStr;
      }
      if (text.includes("*") || text.includes("?")) {
        let match = wildcards.get(text);
        if (!match) {
          match = wildcardMatcher(text);
          wildcards.set(text, match);
        }
        return match(String(cellVal ?? ""));
      }
      return (cellVal === null ? "" : String(cellVal)).toLowerCase() === text.toLowerCase();
    };

    const callFunction = (nameRaw: string, rawArgs: () => EvalArg[]): CellScalar => {
      const name = nameRaw.toUpperCase();
      this.tick();

      if (name === "IFERROR") {
        const start = pos;
        let value: CellScalar;
        try {
          value = resolveScalar(parseComparison());
        } catch (error) {
          // Unsupported operations, cycles and resource limits are not Excel errors.
          if (!(error instanceof Error) || !["DIV_ZERO", "VALUE_ERROR"].includes(error.message))
            throw error;
          pos = start;
          skipArg();
          if (next()?.kind !== "comma") throw new Error("UNSUPPORTED_FORMULA");
          value = resolveScalar(parseComparison());
          if (next()?.kind !== "rparen") throw new Error("UNSUPPORTED_FORMULA");
          return value;
        }
        if (next()?.kind !== "comma") throw new Error("UNSUPPORTED_FORMULA");
        skipArg();
        if (next()?.kind !== "rparen") throw new Error("UNSUPPORTED_FORMULA");
        return value;
      }

      // Special lazy handling for IF so untaken branches don't divide-by-zero.
      if (name === "IF") {
        const condArg = parseComparison();
        if (peek()?.kind !== "comma") throw new Error("UNSUPPORTED_FORMULA");
        next();
        const cond = toBool(resolveScalar(condArg));
        if (cond) {
          const trueVal = resolveScalar(parseComparison());
          if (peek()?.kind === "comma") {
            next();
            skipArg();
          }
          if (peek()?.kind !== "rparen") throw new Error("UNSUPPORTED_FORMULA");
          next();
          return trueVal;
        }
        skipArg();
        let falseVal: CellScalar = false;
        if (peek()?.kind === "comma") {
          next();
          falseVal = resolveScalar(parseComparison());
        }
        if (peek()?.kind !== "rparen") throw new Error("UNSUPPORTED_FORMULA");
        next();
        return falseVal;
      }

      const args = rawArgs();
      switch (name) {
        case "SUM": {
          const nums = collectNumbers(args);
          return normalizeFloat(nums.reduce((acc, v) => acc + v, 0));
        }
        case "AVERAGE": {
          const nums = collectNumbers(args);
          if (!nums.length) throw new Error("DIV_ZERO");
          return normalizeFloat(nums.reduce((acc, v) => acc + v, 0) / nums.length);
        }
        case "COUNT": {
          return collectNumbers(args).length;
        }
        case "COUNTA": {
          let count = 0;
          for (const arg of args) {
            for (const v of iterRange(arg)) {
              if (v !== null && v !== "") count++;
            }
          }
          return count;
        }
        case "MIN": {
          const nums = collectNumbers(args);
          return nums.length ? Math.min(...nums) : 0;
        }
        case "MAX": {
          const nums = collectNumbers(args);
          return nums.length ? Math.max(...nums) : 0;
        }
        case "ROUND": {
          if (args.length < 2) throw new Error("UNSUPPORTED_FORMULA");
          return excelRound(toNumber(resolveScalar(args[0]!)), toNumber(resolveScalar(args[1]!)));
        }
        case "ROUNDUP": {
          if (args.length < 2) throw new Error("UNSUPPORTED_FORMULA");
          const v = toNumber(resolveScalar(args[0]!));
          const factor = 10 ** Math.trunc(toNumber(resolveScalar(args[1]!)));
          return normalizeFloat((v >= 0 ? Math.ceil(v * factor) : Math.floor(v * factor)) / factor);
        }
        case "ROUNDDOWN": {
          if (args.length < 2) throw new Error("UNSUPPORTED_FORMULA");
          const v = toNumber(resolveScalar(args[0]!));
          const factor = 10 ** Math.trunc(toNumber(resolveScalar(args[1]!)));
          return normalizeFloat(Math.trunc(v * factor) / factor);
        }
        case "ABS": {
          if (args.length < 1) throw new Error("UNSUPPORTED_FORMULA");
          return normalizeFloat(Math.abs(toNumber(resolveScalar(args[0]!))));
        }
        case "INT": {
          if (args.length < 1) throw new Error("UNSUPPORTED_FORMULA");
          return Math.floor(toNumber(resolveScalar(args[0]!)));
        }
        case "SUMPRODUCT": {
          if (!args.length || !args.every((arg) => sameShape(args[0]!, arg)))
            throw new Error("VALUE_ERROR");
          const products = iterRange(args[0]!).map((v) => (typeof v === "number" ? v : 0));
          for (const arg of args.slice(1)) {
            const factors = iterRange(arg);
            for (const [index, factor] of factors.entries()) {
              products[index] = typeof factor === "number" ? products[index]! * factor : 0;
            }
          }
          return normalizeFloat(products.reduce((a, b) => a + b, 0));
        }
        case "SUMIFS": {
          if (args.length < 3 || args.length % 2 !== 1) throw new Error("UNSUPPORTED_FORMULA");
          const sum = args[0]!;
          const values = iterRange(sum);
          for (let i = 1; i < args.length; i += 2) {
            const range = args[i]!;
            if (!sameShape(sum, range)) throw new Error("VALUE_ERROR");
            const criteria = resolveScalar(args[i + 1]!);
            for (const [index, cell] of iterRange(range).entries()) {
              if (!matchesCriteria(cell, criteria)) values[index] = null;
            }
          }
          let total = 0;
          for (const value of values) if (typeof value === "number") total += value;
          return normalizeFloat(total);
        }
        case "SUMIF": {
          if (args.length < 2 || args.length > 3) throw new Error("UNSUPPORTED_FORMULA");
          const rangeArg = args[0]!;
          const criteriaVal = resolveScalar(args[1]!);
          const sumArg = args[2] ?? rangeArg;
          const rangeVals = iterRange(rangeArg);
          const sumVals = iterRange(sumArg);
          let total = 0;
          const len = Math.min(rangeVals.length, sumVals.length);
          for (let idx = 0; idx < len; idx++) {
            if (matchesCriteria(rangeVals[idx]!, criteriaVal)) {
              const candidate = sumVals[idx];
              if (typeof candidate === "number" && Number.isFinite(candidate)) {
                total += candidate;
              }
            }
          }
          return normalizeFloat(total);
        }
        case "SUBTOTAL": {
          if (args.length < 2) throw new Error("UNSUPPORTED_FORMULA");
          const code = Math.trunc(toNumber(resolveScalar(args[0]!)));
          const normalizedCode = code > 100 ? code - 100 : code;
          const refs = args.slice(1);
          if (normalizedCode === 1) return callFunction("AVERAGE", () => refs);
          if (normalizedCode === 2) return callFunction("COUNT", () => refs);
          if (normalizedCode === 3) return callFunction("COUNTA", () => refs);
          if (normalizedCode === 4) return callFunction("MAX", () => refs);
          if (normalizedCode === 5) return callFunction("MIN", () => refs);
          if (normalizedCode === 9) return callFunction("SUM", () => refs);
          throw new Error("UNSUPPORTED_FORMULA");
        }
        default:
          throw new Error("UNSUPPORTED_FORMULA");
      }
    };

    const skipArg = (): void => {
      let depth = 0;
      while (pos < tokens.length) {
        const t = peek()!;
        if (t.kind === "lparen") depth++;
        else if (t.kind === "rparen") {
          if (depth === 0) return;
          depth--;
        } else if (t.kind === "comma" && depth === 0) {
          return;
        }
        next();
      }
    };

    const parseArgList = (): EvalArg[] => {
      const args: EvalArg[] = [];
      if (peek()?.kind === "rparen") {
        next();
        return args;
      }
      while (pos < tokens.length) {
        args.push(parseComparison());
        if (peek()?.kind === "comma") {
          next();
          continue;
        }
        if (peek()?.kind === "rparen") {
          next();
          return args;
        }
        throw new Error("UNSUPPORTED_FORMULA");
      }
      throw new Error("UNSUPPORTED_FORMULA");
    };

    const parseComparison = (): EvalArg => {
      let left = parseConcat();
      while (
        peek()?.kind === "op" &&
        ["=", "<>", "<", "<=", ">", ">="].includes((peek() as { value: string }).value)
      ) {
        const op = (next() as { kind: "op"; value: string }).value;
        const right = parseConcat();
        const a = resolveScalar(left);
        const b = resolveScalar(right);
        let res = false;
        if (typeof a === "number" && typeof b === "number") {
          if (op === "=") res = Math.abs(a - b) < 1e-12;
          else if (op === "<>") res = Math.abs(a - b) >= 1e-12;
          else if (op === "<") res = a < b;
          else if (op === "<=") res = a <= b;
          else if (op === ">") res = a > b;
          else if (op === ">=") res = a >= b;
        } else {
          const sa = a === null ? "" : String(a).toLowerCase();
          const sb = b === null ? "" : String(b).toLowerCase();
          if (op === "=") res = sa === sb;
          else if (op === "<>") res = sa !== sb;
          else if (op === "<") res = sa < sb;
          else if (op === "<=") res = sa <= sb;
          else if (op === ">") res = sa > sb;
          else if (op === ">=") res = sa >= sb;
        }
        left = { kind: "scalar", value: res };
      }
      return left;
    };

    const parseConcat = (): EvalArg => {
      let left = parseAddSub();
      while (peek()?.kind === "op" && (peek() as { value: string }).value === "&") {
        next();
        const right = parseAddSub();
        const a = resolveScalar(left);
        const b = resolveScalar(right);
        left = { kind: "scalar", value: `${a ?? ""}${b ?? ""}` };
      }
      return left;
    };

    const parseAddSub = (): EvalArg => {
      let left = parseMulDiv();
      while (
        peek()?.kind === "op" &&
        ((peek() as { value: string }).value === "+" || (peek() as { value: string }).value === "-")
      ) {
        const op = (next() as { kind: "op"; value: string }).value;
        const right = parseMulDiv();
        const a = toNumber(resolveScalar(left));
        const b = toNumber(resolveScalar(right));
        left = { kind: "scalar", value: normalizeFloat(op === "+" ? a + b : a - b) };
      }
      return left;
    };

    const parseMulDiv = (): EvalArg => {
      let left = parsePower();
      while (
        peek()?.kind === "op" &&
        ((peek() as { value: string }).value === "*" || (peek() as { value: string }).value === "/")
      ) {
        const op = (next() as { kind: "op"; value: string }).value;
        const right = parsePower();
        const a = toNumber(resolveScalar(left));
        const b = toNumber(resolveScalar(right));
        if (op === "/" && b === 0) throw new Error("DIV_ZERO");
        left = { kind: "scalar", value: normalizeFloat(op === "*" ? a * b : a / b) };
      }
      return left;
    };

    const parsePower = (): EvalArg => {
      const left = parseUnary();
      if (peek()?.kind === "op" && (peek() as { value: string }).value === "^") {
        next();
        const right = parsePower();
        return {
          kind: "scalar",
          value: normalizeFloat(toNumber(resolveScalar(left)) ** toNumber(resolveScalar(right))),
        };
      }
      return left;
    };

    const parseUnary = (): EvalArg => {
      if (
        peek()?.kind === "op" &&
        ((peek() as { value: string }).value === "+" || (peek() as { value: string }).value === "-")
      ) {
        const op = (next() as { kind: "op"; value: string }).value;
        const operand = parseUnary();
        const n = toNumber(resolveScalar(operand));
        return { kind: "scalar", value: normalizeFloat(op === "-" ? -n : n) };
      }
      let primary = parsePrimary();
      while (peek()?.kind === "op" && (peek() as { value: string }).value === "%") {
        next();
        primary = {
          kind: "scalar",
          value: normalizeFloat(toNumber(resolveScalar(primary)) / 100),
        };
      }
      return primary;
    };

    const parsePrimary = (): EvalArg => {
      this.tick();
      const tok = next();
      if (!tok) throw new Error("UNSUPPORTED_FORMULA");
      if (tok.kind === "num") return { kind: "scalar", value: tok.value };
      if (tok.kind === "str") return { kind: "scalar", value: tok.value };
      if (tok.kind === "lparen") {
        const inner = parseComparison();
        if (peek()?.kind !== "rparen") throw new Error("UNSUPPORTED_FORMULA");
        next();
        return inner;
      }
      if (tok.kind === "sheetRef") {
        const startParsed = parseCellRef(tok.ref);
        if (!startParsed) throw new Error("UNSUPPORTED_FORMULA");
        if (peek()?.kind === "colon") {
          next();
          const endTok = next();
          const endRef =
            endTok?.kind === "ident" ? endTok.value : endTok?.kind === "sheetRef" ? endTok.ref : "";
          const endParsed = parseCellRef(endRef);
          if (!endParsed) throw new Error("UNSUPPORTED_FORMULA");
          return {
            kind: "range",
            sheet: tok.sheet,
            startCol: Math.min(startParsed.col, endParsed.col),
            startRow: Math.min(startParsed.row, endParsed.row),
            endCol: Math.max(startParsed.col, endParsed.col),
            endRow: Math.max(startParsed.row, endParsed.row),
          };
        }
        return { kind: "scalar", value: this.getCellValue(tok.sheet, tok.ref) };
      }
      if (tok.kind === "ident") {
        const upper = tok.value.toUpperCase();
        if (peek()?.kind === "lparen") {
          next();
          return { kind: "scalar", value: callFunction(upper, parseArgList) };
        }
        if (upper === "TRUE") return { kind: "scalar", value: true };
        if (upper === "FALSE") return { kind: "scalar", value: false };
        const startParsed = parseCellRef(tok.value);
        if (!startParsed) throw new Error("UNSUPPORTED_FORMULA");
        if (peek()?.kind === "colon") {
          next();
          const endTok = next();
          const endRef = endTok?.kind === "ident" ? endTok.value : "";
          const endParsed = parseCellRef(endRef);
          if (!endParsed) throw new Error("UNSUPPORTED_FORMULA");
          return {
            kind: "range",
            sheet: sheetName,
            startCol: Math.min(startParsed.col, endParsed.col),
            startRow: Math.min(startParsed.row, endParsed.row),
            endCol: Math.max(startParsed.col, endParsed.col),
            endRow: Math.max(startParsed.row, endParsed.row),
          };
        }
        return { kind: "scalar", value: this.getCellValue(sheetName, tok.value) };
      }
      throw new Error("UNSUPPORTED_FORMULA");
    };

    const result = parseComparison();
    if (pos !== tokens.length) throw new Error("UNSUPPORTED_FORMULA");
    return resolveScalar(result);
  }
}

export type XlsxColumnStats = {
  column: string;
  header: string;
  numericCount: number;
  sum: number;
  min: number;
  max: number;
};

export type XlsxSummaryRow = {
  row: number;
  text: string;
  cells: Record<string, { value: number | string | boolean; formula?: string }>;
};

export type XlsxSheetStats = {
  name: string;
  totalRows: number;
  totalCols: number;
  headers: string[];
  formulaCellCount: number;
  evaluatedFormulaCount: number;
  unresolvedFormulaCount: number;
  numericColumns: XlsxColumnStats[];
  summaryRows: XlsxSummaryRow[];
};

export type XlsxRowEntry = {
  row: number; // 1-based Excel row number
  values: string[];
  text: string; // "R<row>: <tab-separated>"
};

export type XlsxSheetData = {
  name: string;
  stats: XlsxSheetStats;
  rows: XlsxRowEntry[];
};

export type XlsxWorkbookResult = {
  totalSheets: number;
  sheetNames: string[];
  sheets: XlsxSheetData[];
};

function aggregateRange(formula: string, column: string) {
  const clean = formula.trim().replace(/^=/, "").replace(/\$/g, "").toUpperCase();
  if (
    !/^(?:(?:ROUND|ROUNDUP|ROUNDDOWN|IFERROR)\s*\(\s*)*(?:SUM|SUBTOTAL|AVERAGE|SUMIFS?|SUMPRODUCT)\s*\(/.test(
      clean,
    )
  )
    return false;
  // A horizontal SUM on one line is detail, not a sheet total.
  for (const [, from, first, to, last] of clean.matchAll(
    /\b([A-Z]+)(\d+)\s*:\s*([A-Z]+)(\d+)\b/g,
  )) {
    if ((from === column && to === column) || first !== last) return true;
  }
  return false;
}

function formatCellDisplay(v: CellScalar): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(normalizeFloat(v));
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  return String(v)
    .replace(/[\r\n\t]+/g, " ")
    .trim();
}

export function extractXlsxWorkbook(bytes: Uint8Array): XlsxWorkbookResult {
  inspectWorkbook(bytes);
  const book = XLSX.read(bytes, {
    type: "array",
    cellFormula: true,
    cellHTML: false,
    cellStyles: false,
    bookVBA: false,
    sheetRows: MAX_XLSX_SHEET_ROWS + 1,
  });

  const evaluator = new FormulaEvaluator(book);
  const sheets: XlsxSheetData[] = [];
  let totalCellCount = 0;

  for (const sheetName of book.SheetNames) {
    const tab = book.Sheets[sheetName];
    if (!tab || tab["!fullref"]) rejectWorkbook();

    // Strip any benign hyperlink metadata without rejecting the workbook.
    const rowCells = new Map<
      number,
      Map<
        number,
        {
          colStr: string;
          ref: string;
          value: CellScalar;
          display: string;
          formula?: string;
          unresolved?: boolean;
        }
      >
    >();

    let maxRow = 0;
    let maxCol = -1;
    let formulaCellCount = 0;
    let evaluatedFormulaCount = 0;
    let unresolvedFormulaCount = 0;

    for (const ref of Object.keys(tab)) {
      if (ref.startsWith("!")) continue;
      const parsed = parseCellRef(ref);
      if (!parsed) continue;
      const raw = tab[ref] as RawCell | undefined;
      if (!raw) continue;

      totalCellCount++;
      if (totalCellCount > MAX_XLSX_CELLS) rejectWorkbook();

      // Strip benign cell hyperlinks (do not emit external URL targets).
      if (raw.l) {
        delete raw.l;
      }

      let value: CellScalar = null;
      let display = "";
      let formula: string | undefined;
      let unresolved = false;

      if (raw.f) {
        if (DANGEROUS_FORMULA_RE.test(raw.f)) rejectWorkbook();
        formula = raw.f;
        formulaCellCount++;
        if (raw.v !== undefined && raw.v !== null && raw.v !== "") {
          value =
            typeof raw.v === "number"
              ? normalizeFloat(raw.v)
              : typeof raw.v === "boolean"
                ? raw.v
                : String(raw.v);
          display = formatCellDisplay(value);
        } else {
          try {
            value = evaluator.getCellValue(sheetName, ref);
            evaluatedFormulaCount++;
            display = formatCellDisplay(value);
          } catch {
            unresolved = true;
            unresolvedFormulaCount++;
            value = null;
            display = `[FORMULA_UNRESOLVED: =${raw.f}]`;
          }
        }
      } else if (raw.v !== undefined && raw.v !== null) {
        value =
          typeof raw.v === "number"
            ? normalizeFloat(raw.v)
            : typeof raw.v === "boolean"
              ? raw.v
              : String(raw.v);
        display = formatCellDisplay(value);
      }

      if (!display) continue;
      if (parsed.row > maxRow) maxRow = parsed.row;
      if (parsed.col > maxCol) maxCol = parsed.col;

      let cols = rowCells.get(parsed.row);
      if (!cols) {
        cols = new Map();
        rowCells.set(parsed.row, cols);
      }
      cols.set(parsed.col, {
        colStr: parsed.colStr,
        ref,
        value,
        display,
        formula,
        unresolved,
      });
    }

    const sortedRowNums = [...rowCells.keys()].sort((a, b) => a - b);
    const totalCols = maxCol + 1;
    const headers: string[] = [];
    const headerRow = sortedRowNums.slice(0, 10).find((n) => {
      const row = rowCells.get(n)!;
      return (
        row.size >= Math.min(totalCols, 2) &&
        [...row.values()].every((cell) => typeof cell.value === "string" && !cell.formula)
      );
    });
    if (headerRow !== undefined) {
      const header = rowCells.get(headerRow)!;
      for (let c = 0; c < totalCols; c++) headers.push(header.get(c)?.display ?? "");
    }

    const colAcc = new Map<
      number,
      {
        column: string;
        header: string;
        numericCount: number;
        sum: number;
        min: number;
        max: number;
      }
    >();
    const rows: XlsxRowEntry[] = [];
    const summaryRows: XlsxSummaryRow[] = [];

    for (const rowNum of sortedRowNums) {
      const cols = rowCells.get(rowNum)!;
      let highestColInRow = -1;
      for (const c of cols.keys()) {
        if (c > highestColInRow) highestColInRow = c;
      }
      const values: string[] = [];
      const labeledTotal =
        rowNum !== headerRow &&
        [0, 1, 2].some((c) =>
          /(?:合计|总计|小计|汇总|总价|\b(?:total|sum)\b)(?:\s*[（(][^()（）]*[）)])?\s*[:：]?$/i.test(
            cols.get(c)?.display ?? "",
          ),
        );
      let rowHasAggregate = false;
      const summaryCells: Record<string, { value: number | string | boolean; formula?: string }> =
        {};

      for (let c = 0; c <= highestColInRow; c++) {
        const entry = cols.get(c);
        values.push(entry?.display ?? "");
        if (!entry) continue;

        const aggregate = !!entry.formula && aggregateRange(entry.formula, entry.colStr);
        if (aggregate) rowHasAggregate = true;
        if (entry.value !== null) {
          summaryCells[entry.ref] = {
            value: entry.value,
            ...(entry.formula ? { formula: `=${entry.formula}` } : {}),
          };
        }

        if (
          typeof entry.value === "number" &&
          Number.isFinite(entry.value) &&
          !aggregate &&
          !labeledTotal
        ) {
          let acc = colAcc.get(c);
          if (!acc) {
            acc = {
              column: entry.colStr,
              header: headers[c] ?? "",
              numericCount: 0,
              sum: 0,
              min: entry.value,
              max: entry.value,
            };
            colAcc.set(c, acc);
          }
          acc.numericCount++;
          acc.sum += entry.value;
          if (entry.value < acc.min) acc.min = entry.value;
          if (entry.value > acc.max) acc.max = entry.value;
        }
      }

      const text = `R${rowNum}: ${values.join("\t")}`;
      rows.push({ row: rowNum, values, text });

      if (rowHasAggregate || labeledTotal) {
        if (summaryRows.length < 20) {
          summaryRows.push({ row: rowNum, text, cells: summaryCells });
        }
      }
    }

    const numericColumns: XlsxColumnStats[] = [...colAcc.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, acc]) => ({
        column: acc.column,
        header: acc.header,
        numericCount: acc.numericCount,
        sum: normalizeFloat(acc.sum),
        min: normalizeFloat(acc.min),
        max: normalizeFloat(acc.max),
      }));

    sheets.push({
      name: sheetName,
      stats: {
        name: sheetName,
        totalRows: rows.length,
        totalCols,
        headers,
        formulaCellCount,
        evaluatedFormulaCount,
        unresolvedFormulaCount,
        numericColumns,
        summaryRows,
      },
      rows,
    });
  }

  return {
    totalSheets: sheets.length,
    sheetNames: book.SheetNames,
    sheets,
  };
}

export function formatXlsxSheetStatsHeader(sheet: XlsxSheetData): string {
  const { stats } = sheet;
  const lines: string[] = [
    `## Sheet: ${sheet.name} (totalRows=${stats.totalRows}, totalCols=${stats.totalCols}, formulas=${stats.formulaCellCount}, evaluated=${stats.evaluatedFormulaCount}, unresolved=${stats.unresolvedFormulaCount})`,
  ];
  if (stats.numericColumns.length > 0) {
    const colText = stats.numericColumns
      .map(
        (c) =>
          `${c.column}${c.header ? `(${c.header})` : ""}: sum=${c.sum}, min=${c.min}, max=${c.max}, count=${c.numericCount}`,
      )
      .join(" | ");
    const label = stats.unresolvedFormulaCount
      ? "[部分公式未求值，仅统计已解析值]"
      : "[表级预求值总计] [全表数值列精确统计(100%行)]";
    lines.push(`${label} ${colText}`);
  }
  if (stats.summaryRows.length > 0) {
    lines.push(`[汇总行精确值] ${stats.summaryRows.map((r) => r.text).join(" ; ")}`);
  }
  return lines.join("\n");
}

export function formatXlsxCompactText(workbook: XlsxWorkbookResult): string {
  const sections: string[] = [];
  for (const sheet of workbook.sheets) {
    const lines: string[] = [formatXlsxSheetStatsHeader(sheet)];
    for (const row of sheet.rows) {
      lines.push(row.text);
    }
    sections.push(lines.join("\n"));
  }
  return sections.join("\n\n");
}

export function readXlsxRows(
  workbook: XlsxWorkbookResult,
  options: { sheet?: string; rowStart?: number; rowEnd?: number; maxChars?: number } = {},
): {
  sheet: string;
  stats: XlsxSheetStats;
  readRange: { rowStart: number; rowEnd: number; totalRows: number };
  content: string;
  truncated: boolean;
} {
  const target = options.sheet
    ? workbook.sheets.find((s) => s.name === options.sheet)
    : workbook.sheets[0];
  if (!target) {
    throw new Error(`工作表不存在，可用工作表：${workbook.sheetNames.join(", ")}`);
  }
  const totalRows = target.stats.totalRows;
  const minExcelRow = target.rows[0]?.row ?? 1;
  const maxExcelRow = target.rows[target.rows.length - 1]?.row ?? 0;
  const start = Math.max(1, Math.floor(options.rowStart ?? minExcelRow));
  const defaultEnd = Math.min(maxExcelRow, start + 99);
  const end = Math.max(
    start,
    Math.min(maxExcelRow || start, Math.floor(options.rowEnd ?? defaultEnd)),
  );
  const maxChars = Math.max(1024, options.maxChars ?? 16_000);

  const selected = target.rows.filter((r) => r.row >= start && r.row <= end);
  const lines: string[] = [];
  let chars = 0;
  let actualStart = selected[0]?.row ?? start;
  let actualEnd = actualStart;
  let truncatedByChars = false;

  for (const row of selected) {
    const nextChars = chars + row.text.length + 1;
    if (lines.length > 0 && nextChars > maxChars) {
      truncatedByChars = true;
      break;
    }
    if (lines.length === 0) actualStart = row.row;
    actualEnd = row.row;
    lines.push(row.text);
    chars = nextChars;
  }

  return {
    sheet: target.name,
    stats: target.stats,
    readRange: {
      rowStart: lines.length ? actualStart : start,
      rowEnd: lines.length ? actualEnd : end,
      totalRows,
    },
    content: lines.join("\n"),
    truncated: truncatedByChars || end < maxExcelRow,
  };
}

export type XlsxSearchMatch = {
  sheet: string;
  row: number;
  text: string;
};

export function searchXlsxWorkbook(
  workbook: XlsxWorkbookResult,
  query: string,
  options: { sheet?: string; limit?: number } = {},
): { matchCount: number; matches: XlsxSearchMatch[]; truncated: boolean } {
  const needle = query.trim().toLowerCase();
  if (!needle) return { matchCount: 0, matches: [], truncated: false };
  const cap = Math.max(1, Math.min(100, options.limit ?? 30));
  const sheets = options.sheet
    ? workbook.sheets.filter((s) => s.name === options.sheet)
    : workbook.sheets;
  const matches: XlsxSearchMatch[] = [];
  let matchCount = 0;

  for (const sheet of sheets) {
    for (const row of sheet.rows) {
      if (row.text.toLowerCase().includes(needle)) {
        matchCount++;
        if (matches.length < cap) {
          matches.push({ sheet: sheet.name, row: row.row, text: row.text });
        }
      }
    }
  }

  return { matchCount, matches, truncated: matchCount > matches.length };
}
