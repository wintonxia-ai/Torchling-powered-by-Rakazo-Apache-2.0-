import { expect, it } from "vitest";
import { dispatchable, refusalText } from "../../workflows/dispatchable";
import type { Receipt } from "./api";
import { confirmation, correction, imported, monthly, parseCsv, pendingRows } from "./rows";

const header =
  "date,merchant,amount,_entry_id,_recorded_at,_actor_user_id,_dm_turn_id,_bot_id,_row_status,_relates_to,_receipt_id,_source_note";
it("matches the source and drops both confirmed and reversed pending rows", () => {
  const ids = Array.from({ length: 5 }, () => crypto.randomUUID());
  const csv = [
    header,
    ...ids.map(
      (id, i) =>
        '2026-12-01,"越,峰",123.00,' +
        id +
        ",time,user,turn,post," +
        (i < 3 ? "pending," : i === 3 ? "reversal," + ids[0] : "confirmed," + ids[1]) +
        ",,",
    ),
  ].join("\r\n");
  const result = pendingRows("post", "daily-procurement-2026-12.csv", csv);
  expect(result).toHaveLength(1);
  const item = result[0]!;
  expect(item.id).toBe(ids[2]);
  const entry = correction(item, { ...item.row, amount: "111.50" }, "one", "two");
  expect(entry).toMatchObject({
    action: "correct",
    reversesEntryId: ids[2],
    columns: ["date", "merchant", "amount"],
    row: { merchant: "越,峰", amount: "-123.00" },
    idempotencyKey: "one",
    replacement: { row: { amount: "111.50" }, idempotencyKey: "two" },
  });
  expect(entry).not.toHaveProperty("receiptEntryId");
  expect(() => pendingRows("other", "sample.csv", csv)).toThrow();
  expect(() => pendingRows("post", "sample.csv", csv.replace("_entry_id", "id"))).toThrow();
  expect(parseCsv('a,"b""c\nx"')).toEqual([["a", 'b"c\nx']]);
});
it("bounds each confirmation to 200 distinct entries with unique receipt keys", () => {
  const ids = Array.from({ length: 200 }, () => crypto.randomUUID());
  const { entries } = confirmation(ids, () => crypto.randomUUID());
  expect(entries.map((r) => r.confirmsEntryId)).toEqual(ids);
  expect(new Set(entries.map((r) => r.idempotencyKey)).size).toBe(200);
  for (const bad of [[], ["a", "a"], [...ids, "one"]])
    expect(() => confirmation(bad, String)).toThrow();
});
it("deduplicates, filters refunds and cancellation, discards private columns and recomputes order keys", async () => {
  const header = "订单号,支付时间,商品名称,交易对方,实付金额,退款金额,订单状态,收货地址";
  const line = "0001,2026-12-04 10:32:11,胶带13800000000,北辰,30.56,2.01,已支付,私有地址";
  const data = await monthly(
    [header, line, line, line.replace("2.01", "30.56"), line.replace("已支付", "已取消")].join(
      "\n",
    ),
    false,
  );
  expect(data.skipped).toBe(3);
  expect(data.rows[0]).toMatchObject({
    amount: "28.55",
    orderNo: "0001",
    product: "胶带[已隐藏]",
    key: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(JSON.stringify(data)).not.toContain("私有地址");
  expect((await monthly(JSON.stringify(data), true)).rows).toEqual(data.rows);
  await expect(
    monthly(JSON.stringify([{ ...data.rows[0], amount: "50.00" }]), true),
  ).rejects.toThrow();
  expect(
    imported(data.rows, [{ entryId: "receipt", rowStatus: "pending" } as Receipt])[0]?.columns,
  ).toEqual([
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
  ]);
});
it("excludes public sources from dispatch and preserves the server refusal", async () => {
  const rows = [
    { id: "own" },
    { id: "linked", membershipKind: "external_link" },
    { id: "public", kind: "public" },
    { id: "source", publicBotId: "public" },
    { id: "retired", membershipKind: "public_service_link" },
  ];
  expect(dispatchable(rows)).toEqual(rows.slice(0, 2));
  const error = "引用的公共 Bot 仅作单向只读数据源，不可排入私有工作流节点";
  expect(await refusalText(Response.json({ error }, { status: 403 }), "拒绝")).toBe(error);
});
