import { createHash } from "node:crypto";
import * as XLSX from "@e965/xlsx";
import { csvRows } from "@rakazo/contracts/public-ledger";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it } from "vitest";
import { parseMonthly } from "./monthly-bills.js";

const header = [
  "订单编号",
  "子订单号",
  "付款时间",
  "商品名称",
  "店铺名称",
  "实付金额",
  "退款金额",
  "交易状态",
  "收货人",
  "手机号",
  "收货地址",
  "身份证号",
];
const sample = [
  "001122334455667788",
  "002",
  "2026/1/3 12:34:56",
  "=SUM(2,3)",
  "店铺",
  "￥125.50",
  "25.25",
  "部分退款",
  "姓名样例",
  "13800000000",
  "地址样例",
  "110000200001019980",
];
it.each([".csv", ".xlsx"])(
  "reads official columns, omits personal columns and deduplicates %s",
  (format) => {
    const data = [header, sample, sample, [...sample.slice(0, 6), "125.50", "全额退款"]];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), "月账");
    const entries = unzipSync(XLSX.write(wb, { type: "buffer", bookType: "xlsx" }));
    // The library registers a default binary macro type even for workbooks with no binary parts.
    const ct = "[Content_Types].xml";
    entries[ct] = strToU8(
      strFromU8(entries[ct] ?? new Uint8Array()).replace(/<Default Extension="bin" [^>]*\/>/, ""),
    );
    const bytes =
      format === ".xlsx"
        ? Buffer.from(zipSync(entries))
        : Buffer.from(
            "\uFEFF导出清单\r\n" + data.map((r) => r.map((v) => `"${v}"`).join(",")).join("\r\n"),
          );
    const result = parseMonthly(bytes, format);
    expect(result.duplicates).toBe(1);
    expect(result.skipped).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      key: createHash("sha256").update("0011223344556677880022026-01-03 12:34:56").digest("hex"),
      product: "'=SUM(2,3)",
      amount: "100.25",
    });
    expect(JSON.stringify(result)).not.toMatch(/姓名样例|13800000000|地址样例|110000200001019980/);
    expect(csvRows(result.csv)[1]?.[3]).toBe("'=SUM(2,3)");
  },
);
it("filters incoming Alipay transfers and checks conflicting refunds", () => {
  const csv =
    "交易时间,交易订单号,交易对方,商品说明,金额（元）,收/支,交易状态\n2026-01-02 00:00:00,112,店铺,笔,3.40,支出,交易成功\n";
  const result = parseMonthly(
    Buffer.from(`${csv}2026-01-02 00:00:00,113,店铺,笔,3.40,收入,交易成功`),
    ".csv",
  );
  expect(result.rows[0]?.amount).toBe("3.40");
  expect(result.skipped).toBe(1);
  expect(() =>
    parseMonthly(Buffer.from(`${csv}2026-01-02 00:00:00,112,店铺,笔,4.40,支出,交易成功`), ".csv"),
  ).toThrow("同一订单");
});
