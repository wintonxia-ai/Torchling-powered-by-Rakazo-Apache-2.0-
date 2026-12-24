import { randomUUID } from "node:crypto";
import type { Operation, Resources, UsageReceipt } from "@rakazo/contracts/stage-a";
import { RefSchema } from "@rakazo/contracts/stage-a";
import { Pool } from "pg";
import { expect, it, vi } from "vitest";
import { transfer } from "./delegation.js";
import type { BillingTx, Limits } from "./quota.js";
import { evaluate, reserve, settle, settlementRecord, settlementUsage } from "./quota.js";

const usage = (n: number): Resources => ({
  tokens: n,
  steps: n,
  costMicros: String(n),
  currency: "CNY",
  calls: n,
  elapsedMs: n,
  slots: n,
});
const caps = (n: number) => ({
  root: usage(n),
  orgDay: usage(n),
  orgMonth: usage(n),
  payerDay: usage(n),
  payerMonth: usage(n),
});
const limits: Limits = {
  caps: caps(10),
  warningPercent: 80,
  timeZone: "Asia/Shanghai",
  rate: { id: "rate", rev: "1", digest: "a".repeat(64) },
  deadline: 1000000,
  stopped: false,
};
it("keeps immutable bot identities across organizations and denies loops and the fourth hop", () => {
  const b = transfer(["A"], "A", "B"),
    c = transfer(b.chain, "B", "C"),
    d = transfer(c.chain, "C", "D");
  expect([b.depth, c.depth, d.depth]).toEqual([1, 2, 3]);
  expect(() => transfer(d.chain, "D", "E")).toThrow();
  expect(() => transfer(["A"], "A", "A")).toThrow();
  expect(() => transfer(b.chain, "B", "A")).toThrow();
  expect(transfer(d.chain, "D", "C", "return")).toEqual({ ...d, dispatch: false });
});
it.each(["root", "orgDay", "orgMonth", "payerDay", "payerMonth"] as const)(
  "checks each independent cap and warning for %s",
  (bucket) => {
    const actual = { ...caps(0), [bucket]: usage(7) };
    expect(evaluate(limits, usage(1), actual, [], "r", "p", 0).alarms).toHaveLength(6);
    expect(evaluate(limits, usage(4), actual, [], "r", "p", 0).alarms[0]).toMatchObject({
      bucket,
      level: "stop",
    });
  },
);
it("keeps holds across retries and time boundaries on the same billing root", () => {
  expect(
    evaluate(
      limits,
      usage(3),
      caps(0),
      [{ root_id: "r", payer_id: "p", day_key: "prior", month_key: "prior", bounds: usage(8) }],
      "r",
      "p",
      0,
    ).alarms[0],
  ).toMatchObject({ bucket: "root", level: "stop" });
});
it("counts a confirmed receipt once and rejects a changed amount or a different operation", () => {
  const receipt: UsageReceipt = {
    v: 1,
    operationId: "step",
    rootId: "turn",
    status: "confirmed",
    receiptRef: { id: "usage", rev: "1", digest: "d".repeat(64) },
    usage: { ...usage(2), slots: 0 },
  };
  const row = {
    operation_id: "step",
    root_id: "turn",
    settled_usage_id: "usage",
    receipt_digest: settlementRecord(receipt),
  };
  expect(settlementUsage(row)).toEqual(receipt.usage);
  expect(settlementUsage({ ...row, receipt_digest: row.receipt_digest.slice(0, 64) })).toBeNull();
  expect(() => settlementUsage({ ...row, operation_id: "other" })).toThrow();
  expect(() =>
    settlementUsage({
      ...row,
      receipt_digest: row.receipt_digest.replace('"tokens":2', '"tokens":1'),
    }),
  ).toThrow();
});

const port = Number(process.env.A2_PG_PORT);
it.runIf(Number.isInteger(port) && port > 58000 && port < 65000)(
  "serializes real concurrent reservations, idempotent settlement and conflicting digests on isolated PG15",
  async () => {
    const pool = new Pool({
      host: "127.0.0.1",
      port,
      user: "rakazo_stage_a_billing",
      database: "a2_disposable",
      max: 4,
    });
    const org = randomUUID(),
      root = randomUUID();
    const verify = vi.fn(async () => true),
      alert = vi.fn(async () => {});
    async function inTx<T>(fn: (tx: BillingTx) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT set_config('app.org_id',$1,true),set_config('app.rls_bypass','off',true)",
          [org],
        );
        const result = await fn({
          client,
          org,
          space: "s",
          payer: "p",
          run: "r",
          now: () => 1,
          limits: async () => limits,
          authorize: async () => true,
          actual: async () => caps(0),
          verify,
          alert,
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
    const op: Operation = {
      orgId: org,
      actor: "u",
      operationId: "op",
      action: "run",
      rootId: root,
      digest: "a".repeat(64),
    };
    try {
      await expect(inTx((tx) => reserve("wrong", op, usage(1), tx))).rejects.toThrow();
      const same = await Promise.all(
        Array.from({ length: 4 }, () => inTx((tx) => reserve(root, op, usage(6), tx))),
      );
      const ref = RefSchema.parse(same[0]);
      expect(same.every((x) => "digest" in x && x.digest === ref.digest)).toBe(true);
      const others = await Promise.all(
        ["retry1", "retry2"].map((operationId) =>
          inTx((tx) => reserve(root, { ...op, operationId }, usage(4), tx)),
        ),
      );
      expect(others.filter((x) => "code" in x)).toHaveLength(1);
      expect(alert).toHaveBeenCalled();
      await expect(
        inTx((tx) => reserve(root, { ...op, digest: "f".repeat(64) }, usage(6), tx)),
      ).rejects.toMatchObject({ kind: "CONFLICT" });
      const receipt: UsageReceipt = {
        v: 1,
        operationId: op.operationId,
        rootId: root,
        status: "confirmed",
        usage: usage(4),
        receiptRef: { id: "usage", rev: "1", digest: "d".repeat(64) },
      };
      expect(
        await inTx((tx) =>
          settle(
            ref,
            { ...receipt, status: "unknown", usage: { ...usage(4), costMicros: null } },
            tx,
          ),
        ),
      ).toMatchObject({ code: "COST_UNKNOWN" });
      const settled = await Promise.all([1, 2].map(() => inTx((tx) => settle(ref, receipt, tx))));
      expect(settled).toEqual([receipt.receiptRef, receipt.receiptRef]);
      expect(verify).toHaveBeenCalledOnce();
      await expect(
        inTx((tx) => settle(ref, { ...receipt, usage: usage(3) }, tx)),
      ).rejects.toMatchObject({ kind: "CONFLICT" });
    } finally {
      await pool.end();
    }
  },
);
