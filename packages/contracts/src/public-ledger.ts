import { z } from "zod";

export const readOnlyNode = "引用的公共 Bot 仅作单向只读数据源，不可排入私有工作流节点";
export const policyFields = {
  writeMode: z.enum(["none", "scoped_ledger_write"]).default("none"),
  allowedFolders: z
    .array(z.enum(["drafts", "ledgers", "contracts", "suppliers", "receipts"]))
    .min(1)
    .max(5)
    .refine((v) => new Set(v).size === v.length)
    .default(["drafts", "ledgers"]),
  maxBytesPerWrite: z.int().min(1024).max(5242880).default(2097152),
};
export const ledgerPolicy = z.object({
  ...policyFields,
  allowedExtensions: z.array(z.string()),
  version: z.int().positive(),
});
export type LedgerPolicy = z.infer<typeof ledgerPolicy>;

export function safeCell(raw: string) {
  const s = Array.from(raw)
    .filter((c) => (c >= " " && c !== "\x7f") || "\t\n\r".includes(c))
    .join("");
  return /^[ \n]*[\t\r]/.test(s) ||
    (/^[=+@-]/.test(s.trimStart()) && !/^[+-]?\d+(?:\.\d+)?$/.test(s))
    ? `'${s}`
    : s;
}

// RFC 4180. Keep identifiers as text, including leading zeros and embedded commas.
export function csvRows(source: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
  const text = source.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === "," || c === "\n" || c === "\r") {
      row.push(cell);
      cell = "";
      closed = false;
      if (c !== ",") {
        rows.push(row);
        row = [];
        if (c === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (closed) throw Error("CSV 引号后存在非法字符");
    else if (c === '"' && !cell) quoted = true;
    else cell += c;
  }
  if (quoted) throw Error("CSV 引号未闭合");
  if (cell || row.length || closed) rows.push([...row, cell]);
  return rows;
}
export const ledgerKey = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,48}$/);
const row = z.record(
  z.string().regex(/^[a-zA-Z一-龥][a-zA-Z0-9_一-龥]{0,63}$/),
  z.union([z.string(), z.number(), z.boolean(), z.null()]),
);
const idempotencyKey = z.uuid();
export const appendFields = {
  ledgerKey,
  columns: z.array(z.string()).min(1).max(64),
  row,
  idempotencyKey,
  sourceNote: z.string().max(200).optional(),
  receiptEntryId: z.uuid().optional(),
  confirmSimilar: z.boolean().optional(),
};
export const postInputs = {
  write_draft: z.strictObject({
    folder: z.enum(["drafts", "contracts", "suppliers"]),
    fileName: z
      .string()
      .min(1)
      .max(120)
      .refine(
        (s) => s.trim() === s && !s.startsWith(".") && !s.includes("..") && !/[/\\\p{Cc}]/u.test(s),
      ),
    media: z.enum(["text/markdown", "text/csv", "application/json"]),
    content: z.string().min(1),
    idempotencyKey,
  }),
  append_ledger: z
    .strictObject({
      ...appendFields,
      rowStatus: z.enum(["pending", "reversal", "confirmed"]).default("pending"),
      reversesEntryId: z.uuid().optional(),
      confirmsEntryId: z.uuid().optional(),
      replacement: z
        .strictObject({ row, idempotencyKey, sourceNote: appendFields.sourceNote })
        .optional(),
    })
    .refine(
      (v) =>
        new Set(v.columns).size === v.columns.length &&
        v.columns.length === Object.keys(v.row).length &&
        v.columns.every((c) => Object.hasOwn(v.row, c)) &&
        (v.rowStatus === "reversal") === !!v.reversesEntryId &&
        (v.rowStatus === "confirmed") === !!v.confirmsEntryId &&
        (!v.replacement || v.rowStatus === "reversal"),
    ),
  archive_receipt: z.strictObject({ uploadId: z.uuid(), idempotencyKey }),
};
const amount = z.string().regex(/^\d{1,14}\.\d{2}$/);
const order = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/);
const cleaned = z
  .string()
  .max(256)
  .refine((s) => safeCell(s) === s && !/(?:1[3-9]\d{9}|\d{17}[\dXx])/.test(s));
export const monthlyRow = z
  .strictObject({
    orderNo: order,
    subOrderNo: z.union([order, z.literal("")]),
    payTime: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/),
    product: cleaned,
    merchant: cleaned,
    category: cleaned,
    paid: amount,
    refund: amount,
    amount,
    status: cleaned,
    key: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .refine(
    (v) =>
      [v.paid, v.refund, v.amount].every((s) => amount.safeParse(s).success) &&
      BigInt(v.paid.replace(".", "")) - BigInt(v.refund.replace(".", "")) ===
        BigInt(v.amount.replace(".", "")) &&
      v.amount !== "0.00",
  );
export type MonthlyRow = z.infer<typeof monthlyRow>;
