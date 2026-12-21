// Local-only entry point. The adapter package owns the existing workbook reader.
// node --import tsx packages/adapters/src/storage/monthly-bills.ts <file> [csv]
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import * as XLSX from "@e965/xlsx";
import type { MonthlyRow } from "@rakazo/contracts/public-ledger";
import { csvRows, monthlyRow, safeCell } from "@rakazo/contracts/public-ledger";
import { inspectContent } from "../doc-engine/content-inspector.js";

const headers = {
  orderNo: [
    "订单号",
    "订单编号",
    "主订单号",
    "淘宝订单号",
    "交易订单号",
    "商家订单号",
    "商户订单号",
    "交易号",
    "交易流水号",
  ],
  subOrderNo: ["子订单编号", "子订单号", "子单号"],
  payTime: [
    "付款时间",
    "支付时间",
    "交易时间",
    "订单付款时间",
    "交易创建时间",
    "创建时间",
    "订单创建时间",
  ],
  product: ["商品名称", "商品标题", "宝贝标题", "商品说明", "商品", "商品信息", "宝贝名称"],
  merchant: ["商家名称", "店铺名称", "店铺名", "交易对方", "卖家昵称", "商户名称", "卖家会员名"],
  category: ["品类", "商品类别", "交易分类", "商品类目"],
  paid: [
    "实付金额",
    "买家实际支付金额",
    "实付款",
    "买家实付金额",
    "实付",
    "交易金额",
    "金额",
    "订单金额",
    "付款金额",
  ],
  refund: ["退款金额", "成功退款金额", "退款总金额", "退款"],
  status: ["交易状态", "订单状态", "当前状态", "状态"],
  direction: ["收支", "收/支", "收支类型"],
};
const columns = [
  "orderNo",
  "subOrderNo",
  "payTime",
  "product",
  "merchant",
  "category",
  "paid",
  "refund",
  "amount",
  "status",
  "key",
] as const;
const bound = 16 * 1024 * 1024;
function tables(bytes: Buffer, format: string) {
  if (bytes.length > bound) throw Error("月账超过 16 MiB");
  if (format === ".csv") {
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder("gb18030", { fatal: true }).decode(bytes);
    }
    return [csvRows(text)];
  }
  if (format !== ".xlsx") throw Error("请选择 CSV 或 XLSX");
  inspectContent("month.xlsx", bytes);
  const book = XLSX.read(bytes, {
    type: "buffer",
    cellDates: false,
    cellFormula: true,
    cellHTML: false,
  });
  return book.SheetNames.map((name) => {
    const sheet = book.Sheets[name];
    if (!sheet?.["!ref"]) return [];
    const range = XLSX.utils.decode_range(sheet["!ref"]);
    if (range.e.c > 255 || range.e.r > 100000 || (range.e.c + 1) * (range.e.r + 1) > 2000000)
      throw Error("工作表超出月账范围");
    const rows: string[][] = [];
    for (let r = 0; r <= range.e.r; r++) {
      const row: string[] = [];
      for (let c = 0; c <= range.e.c; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })];
        if (cell?.f) throw Error("请导出静态值月账");
        if (
          typeof cell?.v === "number" &&
          Math.abs(cell.v) >= 1e15 &&
          rows.some(
            (header) =>
              headers.orderNo.includes(header[c] ?? "") ||
              headers.subOrderNo.includes(header[c] ?? ""),
          )
        )
          throw Error("长订单号请使用文本格式");
        row.push(cell?.v === undefined ? "" : String(cell.v));
      }
      rows.push(row);
    }
    return rows;
  });
}
function cents(raw: string) {
  const s = raw.replace(/[\s元,，￥¥]/gu, "");
  if (!/^[+-]?\d{1,14}(?:\.\d{1,2})?$/.test(s)) throw Error("请核对金额");
  const [a, b = ""] = s.replace(/^[+-]/, "").split(".");
  return BigInt(a ?? "0") * 100n + BigInt(b.padEnd(2, "0"));
}
const cash = (n: bigint) => `${String(n / 100n)}.${String(n % 100n).padStart(2, "0")}`;
const pad = (n: number) => String(n).padStart(2, "0");
function timestamp(value: string) {
  if (/^\d{5}(\.\d+)?$/.test(value))
    return new Date(Math.round((Number(value) - 25569) * 86400) * 1000)
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");
  const m =
    /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(value);
  if (!m) throw Error("请核对交易日期");
  const text =
    m[1] +
    "-" +
    pad(Number(m[2])) +
    "-" +
    pad(Number(m[3])) +
    " " +
    pad(Number(m[4] ?? 0)) +
    ":" +
    (m[5] ?? "00") +
    ":" +
    (m[6] ?? "00");
  if (new Date(`${text.replace(" ", "T")}Z`).toISOString().slice(0, 19).replace("T", " ") !== text)
    throw Error("无效交易日期");
  return text;
}
const redact = (s: string) =>
  safeCell(
    s
      .replace(/\d{17}[\dXx]|1[3-9]\d{9}/g, "[已隐藏]")
      .replace(/(?:收货人|收件人|收货地址|身份证号?|手机号?|电话)\s*[:：]?.*$/su, "[已隐藏]"),
  ).slice(0, 256);
export function parseMonthly(bytes: Buffer, format: string) {
  const seen = new Map<string, MonthlyRow>();
  let skipped = 0,
    duplicates = 0,
    found = false;
  for (const data of tables(bytes, format.toLowerCase())) {
    let map: Map<string, number> | undefined;
    for (const cells of data) {
      if (!map) {
        const names = cells.map((s) => s.trim().replace(/\s+|[（(]元[）)]/gu, ""));
        const indexes = new Map(
          Object.entries(headers).map(([key, list]) => [
            key,
            list.map((n) => names.indexOf(n)).find((i) => i >= 0) ?? -1,
          ]),
        );
        if (["orderNo", "payTime", "paid"].every((k) => (indexes.get(k) ?? -1) >= 0)) {
          map = indexes;
          found = true;
        }
        continue;
      }
      const raw = (key: keyof typeof headers) => cells[map?.get(key) ?? -1] ?? "";
      const get = (key: keyof typeof headers) => raw(key).trim().replace(/^'/, "");
      if (
        !cells.some((s) => s.trim()) ||
        /^(?:-{3,}|合计|总计|共\d+笔)/.test(cells[0]?.trim() ?? "")
      )
        continue;
      if (
        (/取消|关闭|全额退款|未付款|等待买家付款|退款成功/.test(get("status")) &&
          !get("status").includes("部分")) ||
        ["收入", "不计收支", "不计收支项", "其他"].includes(get("direction"))
      ) {
        skipped++;
        continue;
      }
      if (!get("orderNo") && !get("paid")) continue;
      const paid = cents(get("paid")),
        refund = cents(get("refund") || "0");
      if (refund > paid) throw Error("退款金额超过实付金额");
      if (refund === paid) {
        skipped++;
        continue;
      }
      const orderNo = get("orderNo"),
        subOrderNo = get("subOrderNo"),
        payTime = timestamp(get("payTime"));
      const key = createHash("sha256")
        .update(orderNo + subOrderNo + payTime)
        .digest("hex");
      const parsed = monthlyRow.safeParse({
        orderNo,
        subOrderNo,
        payTime,
        product: redact(raw("product")),
        merchant: redact(raw("merchant")),
        category: redact(raw("category")),
        paid: cash(paid),
        refund: cash(refund),
        amount: cash(paid - refund),
        status: redact(raw("status")),
        key,
      });
      if (!parsed.success) throw Error("请核对订单字段，未输出原始记录");
      const prior = seen.get(key);
      if (prior) {
        if (JSON.stringify(prior) !== JSON.stringify(parsed.data))
          throw Error("同一订单内容不同，请先核对退款或冲红");
        duplicates++;
        continue;
      }
      seen.set(key, parsed.data);
    }
  }
  if (!found) throw Error("未找到订单号、交易时间及实付金额列");
  const rows = [...seen.values()];
  const totals = new Map<string, bigint>();
  for (const r of rows) {
    const group = JSON.stringify([r.payTime.slice(0, 7), r.category, r.merchant]);
    totals.set(group, (totals.get(group) ?? 0n) + cents(r.amount));
  }
  const csv = `${[
    columns.join(","),
    ...rows.map((row) => columns.map((c) => `"${row[c].replaceAll('"', '""')}"`).join(",")),
  ].join("\r\n")}\r\n`;
  return {
    rows,
    csv,
    duplicates,
    skipped,
    totals: [...totals].map(([group, n]) => ({
      group: JSON.parse(group) as string[],
      amount: cash(n),
    })),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  if (!file) throw Error("请指定本机导出文件");
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > bound) throw Error("请选择普通文件");
  const { csv, ...report } = parseMonthly(readFileSync(file), extname(file));
  process.stdout.write(process.argv[3] === "csv" ? csv : JSON.stringify(report));
}
