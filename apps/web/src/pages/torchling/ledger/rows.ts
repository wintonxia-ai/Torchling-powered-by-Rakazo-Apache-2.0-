import type { MonthlyRow, Receipt, Row } from "./api";

// CSV cells may contain embedded line breaks, doubled quotes and commas.
export function parseCsv(text: string) {
  const data: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false,
    closed = false;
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
        if (row.length > 1 || row[0]) data.push(row);
        row = [];
        if (c === "\r" && text[i + 1] === "\n") i++;
      }
    } else if (c === '"' && !cell && !closed) quoted = true;
    else if (closed || c === '"') throw Error("CSV 引号格式有误。");
    else cell += c;
    if (data.length > 100000 || row.length > 256 || cell.length > 1048576)
      throw Error("表格过大，请分批读取。");
  }
  if (quoted) throw Error("CSV 引号未闭合。");
  if (cell || closed || row.length) data.push([...row, cell]);
  return data;
}
export type Pending = { id: string; ledgerKey: string; columns: string[]; row: Row };
const audit = [
  "_entry_id",
  "_recorded_at",
  "_actor_user_id",
  "_dm_turn_id",
  "_bot_id",
  "_row_status",
  "_relates_to",
  "_receipt_id",
  "_source_note",
];
const uuid = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
export function pendingRows(bot: string, name: string, text: string): Pending[] {
  const ledgerKey = name.replace(/\.csv$/i, "");
  const [header = [], ...lines] = parseCsv(text.replace(/^\uFEFF/, ""));
  const columns = header.slice(0, -audit.length);
  if (
    !/^[a-z0-9][a-z0-9_-]{1,48}$/.test(ledgerKey) ||
    !columns.length ||
    columns.length > 64 ||
    new Set(columns).size !== columns.length ||
    columns.some((k) => !/^[a-zA-Z一-龥][a-zA-Z0-9_一-龥]{0,63}$/.test(k)) ||
    !audit.every((key, i) => header[columns.length + i] === key)
  )
    throw Error("请选择保留原文件名、业务列和完整审计列的本岗台账。");
  const results: Pending[] = [];
  const ids = new Set<string>(),
    settled = new Set<string>();
  for (const line of lines) {
    const item: Row = Object.fromEntries(header.map((key, i) => [key, line[i] ?? ""]));
    const id = item._entry_id;
    if (
      !id ||
      !uuid.test(id) ||
      ids.has(id) ||
      line.length !== header.length ||
      item._bot_id !== bot
    )
      throw Error("台账与本岗不符，或记录不完整。");
    ids.add(id);
    if (item._row_status === "pending")
      results.push({
        id,
        ledgerKey,
        columns,
        row: Object.fromEntries(columns.map((k, i) => [k, line[i] ?? ""])),
      });
    else if (item._row_status === "confirmed" || item._row_status === "reversal") {
      if (item._relates_to) settled.add(item._relates_to);
    } else throw Error("无法核实台账状态。");
  }
  return results.filter((r) => !settled.has(r.id));
}
export const positive = (s?: string) => !!s && /^\d{1,14}(\.\d{1,2})?$/.test(s) && /[1-9]/.test(s);
export function correction(item: Pending, row: Row, reverse: string, replace: string) {
  if (!positive(item.row.amount) || !positive(row.amount) || reverse === replace)
    throw Error("请核对金额与更正单号。");
  return {
    action: "correct" as const,
    ledgerKey: item.ledgerKey,
    columns: item.columns,
    row: { ...item.row, amount: "-" + item.row.amount },
    reversesEntryId: item.id,
    idempotencyKey: reverse,
    replacement: { row, idempotencyKey: replace },
  };
}
export function confirmation(ids: string[], key: (i: number) => string) {
  if (!ids.length || ids.length > 200 || new Set(ids).size !== ids.length)
    throw Error("每批请选择 1 至 200 笔不同的待核记录。");
  return {
    action: "confirm" as const,
    entries: ids.map((confirmsEntryId, i) => ({ confirmsEntryId, idempotencyKey: key(i) })),
  };
}

const fields = {
  orderNo: ["订单号", "淘宝订单号", "订单编号", "交易订单号", "交易号", "交易流水号", "商户订单号"],
  subOrderNo: ["子订单号", "子订单编号"],
  payTime: ["付款时间", "支付时间", "交易时间", "订单付款时间"],
  product: ["商品名称", "商品标题", "商品说明", "商品"],
  merchant: ["商家名称", "店铺名称", "交易对方", "卖家昵称", "商户名称"],
  category: ["品类", "交易分类", "商品类目"],
  paid: ["实付金额", "买家实际支付金额", "金额", "实付款", "订单实付金额"],
  refund: ["退款金额", "退款"],
  amount: [],
  status: ["订单状态", "交易状态", "当前状态"],
  direction: ["收/支", "收支"],
};
function monthlyCsv(text: string) {
  const lines = parseCsv(text);
  for (const [n, h] of lines.entries()) {
    const names = h.map((v) => v.replace(/\s+|[（(]元[）)]/gu, ""));
    const indexes = Object.entries(fields).map(
      ([key, aliases]) =>
        [key, names.findIndex((v) => v === key || aliases.some((a) => a === v))] as const,
    );
    if (indexes.some(([k, i]) => ["orderNo", "payTime", "paid"].includes(k) && i < 0)) continue;
    return lines
      .slice(n + 1)
      .map((row) =>
        Object.fromEntries(indexes.map(([k, i]) => [k, row[i]?.trim().replace(/^'/, "") ?? ""])),
      );
  }
  throw Error("未识别订单号、付款时间和实付金额，请先在本机导出脱敏月账。");
}
function cents(s: string) {
  const value = s.replace(/[\s元,，¥￥]/gu, "");
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(value)) throw Error("请核对实付、退款和净额。");
  const [a, b = ""] = value.split(".");
  return BigInt(a ?? "0") * 100n + BigInt(b.padEnd(2, "0"));
}
const cash = (n: bigint) => String(n / 100n) + "." + String(n % 100n).padStart(2, "0");
const clean = (s: string) =>
  Array.from(s)
    .filter((c) => (c >= " " && c !== "\x7f") || "\t\r\n".includes(c))
    .join("")
    .trim()
    .replace(/\d{17}[\dXx]|1[3-9]\d{9}/g, "[已隐藏]")
    .replace(/(?:收货人|收件人|收货地址|身份证号?|手机号?|电话)\s*[:：]?.*$/su, "[已隐藏]")
    .replace(/^([=+@\-\t\r])/, "'$1")
    .slice(0, 256);
export async function monthly(text: string, json: boolean) {
  const input = json ? JSON.parse(text) : monthlyCsv(text);
  const items = Array.isArray(input) ? input : input?.rows;
  if (!Array.isArray(items) || !items.length || items.length > 200)
    throw Error("每批请选择 1 至 200 行月账。");
  const rows = new Map<string, MonthlyRow>();
  for (const item of items) {
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(fields).some((k) => item[k] !== undefined && typeof item[k] !== "string")
    )
      throw Error("请用文本格式导出各列，保留完整订单号。");
    const { orderNo, subOrderNo = "", payTime, status = "", direction = "" } = item;
    if (/关闭|取消|全额退款/.test(status) || /收入|不计收支/.test(direction)) continue;
    if (
      !orderNo ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(orderNo) ||
      (subOrderNo && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(subOrderNo)) ||
      !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(payTime) ||
      new Date(payTime.replace(" ", "T") + "Z").toISOString().slice(0, 19).replace("T", " ") !==
        payTime
    )
      throw Error("请核对订单号与付款时间（年-月-日 时:分:秒）。");
    const paid = cents(item.paid ?? ""),
      refund = cents(item.refund || "0");
    if (paid <= refund) continue;
    if (item.amount && cents(item.amount) !== paid - refund) throw Error("实付减退款与净额不符。");
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(orderNo + subOrderNo + payTime),
    );
    const key = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
    const row = {
      orderNo,
      subOrderNo,
      payTime,
      product: clean(item.product ?? ""),
      merchant: clean(item.merchant ?? ""),
      category: clean(item.category ?? ""),
      paid: cash(paid),
      refund: cash(refund),
      amount: cash(paid - refund),
      status: clean(status),
      key,
    };
    if (
      (item.key && item.key !== key) ||
      (rows.has(key) && JSON.stringify(rows.get(key)) !== JSON.stringify(row))
    )
      throw Error("存在订单冲突，请核对后再导入。");
    rows.set(key, row);
  }
  if (!rows.size) throw Error("没有可导入的支出。");
  return { rows: [...rows.values()], skipped: items.length - rows.size };
}
export function imported(rows: MonthlyRow[], receipts: Receipt[]) {
  return receipts.flatMap((receipt, i) => {
    const record = rows[i];
    if (!record || receipt.duplicate || receipt.rowStatus !== "pending") return [];
    const { key: _, ...row } = record;
    return [
      {
        id: receipt.entryId,
        ledgerKey: "taobao-" + row.payTime.slice(0, 7),
        row,
        columns: Object.keys(row),
      },
    ];
  });
}
