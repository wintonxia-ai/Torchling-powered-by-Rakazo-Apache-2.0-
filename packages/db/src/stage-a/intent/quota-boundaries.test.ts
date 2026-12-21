import { randomUUID } from "node:crypto";
import type { Operation, Resources, UsageReceipt } from "@rakazo/contracts/stage-a";
import { RefSchema } from "@rakazo/contracts/stage-a";
import { Pool } from "pg";
import { expect, it } from "vitest";
import type { BillingTx, Limits } from "./quota.js";
import { evaluate, reserve, settle } from "./quota.js";

const metrics = ["steps", "calls", "tokens", "costMicros", "elapsedMs", "slots"] as const;
const buckets = ["root", "orgDay", "orgMonth", "payerDay", "payerMonth"] as const;
type Metric = (typeof metrics)[number];
type Bucket = (typeof buckets)[number];
const amount = (n: number, metric: Metric = "steps", value = n): Resources => ({
  tokens: n,
  steps: n,
  elapsedMs: n,
  slots: n,
  costMicros: String(n),
  calls: n,
  currency: "CNY",
  [metric]: metric === "costMicros" ? String(value) : value,
});
function all(n: number, bucket: Bucket, metric: Metric, value: number) {
  const rows = {
    root: amount(n),
    orgDay: amount(n),
    orgMonth: amount(n),
    payerDay: amount(n),
    payerMonth: amount(n),
  };
  rows[bucket] = amount(n, metric, value);
  return rows;
}
const cases: [Bucket, Metric][] = [
  ...metrics.map((m): [Bucket, Metric] => ["root", m]),
  ...buckets.slice(1).map((b): [Bucket, Metric] => [b, "costMicros"]),
];
const config = (caps: Limits["caps"]): Limits => ({
  caps,
  warningPercent: 80,
  timeZone: "Asia/Shanghai",
  rate: { id: "rate", rev: "1", digest: "a".repeat(64) },
  deadline: 1000000,
  stopped: false,
});
it("stops even a zero cap and counts confirmed usage together with pending holds", () => {
  for (const [used, pending, limit] of [
    [0, 0, 0],
    [55, 45, 100],
  ] as const) {
    const result = evaluate(
      config(all(500, "root", "steps", limit)),
      amount(1, "steps", 0),
      all(0, "root", "steps", used),
      [
        {
          root_id: "r",
          payer_id: "p",
          day_key: "d",
          month_key: "m",
          bounds: amount(0, "steps", pending),
        },
      ],
      "r",
      "p",
      1,
    );
    expect(result.alarms).toContainEqual(
      expect.objectContaining({ bucket: "root", metric: "steps", level: "stop" }),
    );
  }
});
const port = Number(process.env.A2_PG_PORT);
it.runIf(Number.isInteger(port) && port > 58000 && port < 65000).each(cases)(
  "isolated PG15 %s / %s permits exact fill then refuses new holds at zero increment and rechecks release",
  async (bucket, metric) => {
    const pool = new Pool({
      host: "127.0.0.1",
      port,
      user: "rakazo_stage_a_billing",
      database: "a2_disposable",
      max: 3,
    });
    const org = randomUUID(),
      root = randomUUID(),
      payer = "payer";
    const op: Operation = {
      orgId: org,
      actor: "actor",
      operationId: "first",
      action: "run",
      rootId: root,
      digest: "d".repeat(64),
    };
    const limits = config(all(500, bucket, metric, 100));
    const notifications: Parameters<BillingTx["alert"]>[1] = [];
    let consumed = 0;
    const inTx = async <T>(body: (tx: BillingTx) => Promise<T>) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT set_config('app.org_id',$1,true),set_config('app.rls_bypass','off',true)",
          [org],
        );
        const result = await body({
          client,
          org,
          space: "s",
          payer,
          run: "run",
          now: () => 1,
          limits: async () => limits,
          authorize: async () => true,
          actual: async () => all(0, bucket, metric, consumed),
          verify: async () => true,
          alert: async (id, events) => {
            expect(id).toBe(root);
            notifications.push(...events);
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    };
    const holds = () =>
      inTx(async (tx) =>
        (
          await tx.client.query(
            "SELECT operation_id FROM torchling_governance.a_cost_hold WHERE org=$1 AND state='held' ORDER BY operation_id",
            [org],
          )
        ).rows.map((row) => row.operation_id),
      );
    const issue = (operationId: string, increment: number) =>
      inTx((tx) => reserve(root, { ...op, operationId }, amount(1, metric, increment), tx));
    const status = (result: Awaited<ReturnType<typeof issue>>) =>
      "code" in result ? result.code : "held";
    try {
      const full = RefSchema.parse(await issue("first", 100));
      const initial = await holds();
      expect(initial).toEqual(["first"]);
      const pendingZero = status(await issue("pending-zero", 0));
      const pendingPositive = status(await issue("pending-positive", 1));
      const afterPending = await holds();
      const replay = await issue("first", 100);
      expect(replay).toEqual(full);
      const receipt: UsageReceipt = {
        v: 1,
        operationId: "first",
        rootId: root,
        status: "confirmed",
        usage: amount(1, metric, 100),
        receiptRef: { id: "paid", rev: "1", digest: "a".repeat(64) },
      };
      await inTx((tx) => settle(full, receipt, tx));
      consumed = 100;
      const paidZero = status(await issue("paid-zero", 0));
      const paidPositive = status(await issue("paid-positive", 1));
      const afterPaid = await holds();
      const stops = notifications.filter(
        (e) => e.level === "stop" && e.bucket === bucket && e.metric === metric,
      );
      expect(stops.map((e) => [e.cause, e.confirmed, e.pending, e.requested])).toEqual([
        ["exhausted", "0", "100", "0"],
        ["exhausted", "0", "100", "1"],
        ["exhausted", "100", "0", "0"],
        ["exhausted", "100", "0", "1"],
      ]);
      limits.stopped = true;
      limits.caps = all(500, bucket, metric, 101);
      const locked = status(await issue("waiting", 1));
      expect(await issue("first", 100)).toEqual(full);
      limits.stopped = false;
      limits.caps = all(500, bucket, metric, 100);
      const rechecked = status(await issue("recheck", 0));
      limits.caps = all(500, bucket, metric, 101);
      const contenders = await Promise.all(
        ["x", "y"].map(async (key) => status(await issue(key, 1))),
      );
      const afterRelease = await holds();
      const proof = {
        bucket,
        metric,
        initial,
        pendingZero,
        pendingPositive,
        afterPending,
        replay: "id" in replay && replay.id === full.id,
        paidZero,
        paidPositive,
        afterPaid,
        locked,
        rechecked,
        stops: stops.length,
        stopRecords: stops,
        contenders: contenders.sort(),
        afterRelease,
      };
      if (process.env.A2_RECEIPTS === "1")
        process.stdout.write("A2_CAP " + JSON.stringify(proof) + "\n");
      expect(proof).toMatchObject({
        pendingZero: "COST_STOP",
        pendingPositive: "COST_STOP",
        afterPending: ["first"],
        replay: true,
        paidZero: "COST_STOP",
        paidPositive: "COST_STOP",
        afterPaid: [],
        locked: "COST_STOP",
        rechecked: "COST_STOP",
        stops: 4,
        contenders: ["COST_STOP", "held"],
      });
      expect(afterRelease).toHaveLength(1);
      expect(["x", "y"]).toContain(afterRelease[0]);
    } finally {
      await pool.end();
    }
  },
);
