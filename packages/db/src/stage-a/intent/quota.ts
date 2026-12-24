import { createHash } from "node:crypto";
import type {
  A2Ports,
  Operation,
  Ref,
  Resources,
  StageATx,
  UsageReceipt,
} from "@rakazo/contracts/stage-a";
import {
  IdSchema,
  OperationSchema,
  RefSchema,
  RejectionSchema,
  ResourcesSchema,
  sameRef,
  UsageReceiptSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "pg";

const metrics = ["tokens", "costMicros", "steps", "calls", "elapsedMs", "slots"] as const;
type Bucket = "root" | "orgDay" | "orgMonth" | "payerDay" | "payerMonth";
type Alarm = {
  bucket: Bucket;
  metric: (typeof metrics)[number];
  level: "warning" | "stop";
  cause: "exhausted" | "exceeds" | "threshold" | "deadline";
  confirmed?: string;
  pending?: string;
  requested?: string;
  protectedAmount?: string;
  used: string;
  limit: string;
};
export type Limits = {
  caps: Record<Bucket, Resources>;
  warningPercent: number;
  timeZone: string;
  rate: Ref;
  deadline: number;
  stopped: boolean;
  mandatory?: Resources;
};
export type BillingTx = {
  client: Pick<PoolClient, "query">;
  org: string;
  space: string;
  payer: string;
  run: string;
  now: () => number;
  authorize: (operation: Operation, action: "reserve" | "settle") => Promise<boolean>;
  limits: (root: string) => Promise<Limits>;
  // The billing service reads authoritative usage_records and unresolved holds, including other spaces.
  actual: (
    root: string,
    day: string,
    month: string,
    payer: string,
  ) => Promise<Record<Bucket, Resources>>;
  verify: (usage: UsageReceipt, operation: Operation) => Promise<boolean>;
  alert: (
    root: string,
    events: Alarm[],
    limits: Limits,
    context: { operation: Operation; payer: string; day: string; month: string; at: number },
  ) => Promise<void>;
  optional?: boolean;
};
type Hold = {
  actor: string;
  operation_id: string;
  action: string;
  operation_digest: string;
  root_id: string;
  reservation_digest: string;
  bounds: unknown;
  state: string;
  settled_usage_id: string | null;
  receipt_digest: string | null;
  payer_id: string;
  day_key: string;
  month_key: string;
};
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const conflict = () => new ClientError("CONFLICT", "同一操作的参数或结算回执不一致");
function reservation(row: Pick<Hold, "reservation_digest">) {
  return RefSchema.parse({
    id: "hold-" + row.reservation_digest,
    rev: "1",
    digest: row.reservation_digest,
  });
}
// Keep the original idempotency digest and the verified, content-free receipt
// together. The billing role can read this ledger, but cannot read usage across tenants.
export function settlementRecord(receipt: UsageReceipt) {
  const parsed = UsageReceiptSchema.parse(receipt);
  if (!ResourcesSchema.safeParse(parsed.usage).success) return hash(parsed);
  return `${hash(parsed)}:${JSON.stringify(parsed)}`;
}

export function settlementUsage(
  row: Pick<Hold, "receipt_digest" | "root_id" | "operation_id" | "settled_usage_id">,
) {
  const value = row.receipt_digest;
  if (value && /^[a-f0-9]{64}$/.test(value)) return null; // Older, digest-only settlement.
  if (value?.[64] !== ":") throw conflict();
  const receipt = UsageReceiptSchema.parse(JSON.parse(value.slice(65)));
  if (
    receipt.status !== "confirmed" ||
    receipt.rootId !== row.root_id ||
    receipt.operationId !== row.operation_id ||
    receipt.receiptRef.id !== row.settled_usage_id ||
    hash(receipt) !== value.slice(0, 64)
  )
    throw conflict();
  return ResourcesSchema.parse(receipt.usage);
}

async function lock(tx: BillingTx, root: string) {
  for (const key of [
    ["org", tx.org],
    ["payer", tx.org, tx.payer],
    ["root", tx.org, root],
  ]) {
    await tx.client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      JSON.stringify(key),
    ]);
  }
}
function period(timeZone: string, now: number) {
  if (!timeZone) throw Error("未配置计费时区");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const date = (kind: string) => parts.find((x) => x.type === kind)!.value;
  const month = date("year") + "-" + date("month");
  return { month, day: month + "-" + date("day") };
}
export function evaluate(
  limits: Limits,
  bounds: Resources,
  actual: Record<Bucket, Resources>,
  holds: Pick<Hold, "root_id" | "payer_id" | "day_key" | "month_key" | "bounds">[],
  root: string,
  payer: string,
  now: number,
  optional = false,
) {
  const { day, month } = period(limits.timeZone, now);
  const alarms: Alarm[] = [];
  if (
    !(limits.warningPercent > 0 && limits.warningPercent <= 100) ||
    !Number.isSafeInteger(limits.deadline)
  )
    throw Error("缺少有效预算配置");
  const buckets: Record<Bucket, typeof holds> = {
    root: holds.filter((x) => x.root_id === root),
    orgDay: holds.filter((x) => x.day_key === day),
    orgMonth: holds.filter((x) => x.month_key === month),
    payerDay: holds.filter((x) => x.payer_id === payer && x.day_key === day),
    payerMonth: holds.filter((x) => x.payer_id === payer && x.month_key === month),
  };
  const state = (Object.keys(buckets) as Bucket[]).flatMap((bucket) => {
    const cap = ResourcesSchema.parse(limits.caps[bucket]);
    const spent = ResourcesSchema.parse(actual[bucket]);
    const held = buckets[bucket].map((x) => ResourcesSchema.parse(x.bounds));
    const mandatory =
      optional && limits.mandatory ? ResourcesSchema.parse(limits.mandatory) : undefined;
    if ([spent, ...held, bounds, mandatory].some((x) => x && x.currency !== cap.currency))
      throw Error("预算币种不一致，须先对账");
    return metrics.map((metric) => {
      const confirmed = BigInt(spent[metric]);
      const pending = held.reduce((n, b) => n + BigInt(b[metric]), 0n);
      const requested = BigInt(bounds[metric]);
      const protectedAmount = BigInt(mandatory?.[metric] ?? 0);
      const existing = confirmed + pending;
      const max = BigInt(cap[metric]);
      const detail = {
        bucket,
        metric,
        limit: String(max),
        confirmed: String(confirmed),
        pending: String(pending),
        requested: String(requested),
        protectedAmount: String(protectedAmount),
      };
      return { existing, max, requested, protectedAmount, detail };
    });
  });
  // Existing exhaustion freezes the entire root, including a new action with zero marginal use.
  for (const { existing, max, detail } of state) {
    if (existing >= max)
      alarms.push({ ...detail, level: "stop", cause: "exhausted", used: String(existing) });
  }
  if (alarms.length) return { alarms, day, month };
  // A final reservation may exactly fill the remaining capacity.
  for (const { existing, max, requested, protectedAmount, detail } of state) {
    const total = existing + requested + protectedAmount;
    if (total > max) {
      alarms.push({ ...detail, level: "stop", cause: "exceeds", used: String(total) });
    } else if (
      total > 0n &&
      total * 10000n >= max * BigInt(Math.round(limits.warningPercent * 100))
    ) {
      alarms.push({ ...detail, level: "warning", cause: "threshold", used: String(total) });
    }
  }
  if (now + bounds.elapsedMs > limits.deadline || now >= limits.deadline)
    alarms.push({
      bucket: "root",
      metric: "elapsedMs",
      level: "stop",
      cause: "deadline",
      used: String(now + bounds.elapsedMs),
      limit: String(limits.deadline),
    });
  return { alarms, day, month };
}
export async function reserve(
  root: string,
  operation: Operation,
  bounds: Resources,
  tx: BillingTx,
  signal?: AbortSignal,
) {
  const op = OperationSchema.parse(operation),
    amount = ResourcesSchema.parse(bounds);
  signal?.throwIfAborted();
  if (root !== op.rootId || tx.org !== op.orgId || !(await tx.authorize(op, "reserve")))
    throw Error("原任务或授权不一致");
  for (const id of [tx.payer, tx.run, tx.space]) IdSchema.parse(id);
  await lock(tx, root);
  const { client, payer, org } = tx;
  if (!(await tx.authorize(op, "reserve"))) throw Error("授权已撤回");
  const key = [org, op.actor, op.operationId, op.action];
  const prior = (
    await client.query<Hold>(
      "SELECT * FROM torchling_governance.a_cost_hold WHERE org=$1 AND actor=$2 AND operation_id=$3 AND action=$4 FOR UPDATE",
      key,
    )
  ).rows[0];
  const ref = hash([key, op.digest, root, payer, amount]);
  if (prior) {
    if (prior.reservation_digest !== ref) throw conflict();
    return reservation(prior);
  }
  const limits = await tx.limits(root),
    now = tx.now();
  const { day, month } = period(limits.timeZone, now);
  const held = await client.query<Hold>(
    "SELECT root_id,payer_id,day_key,month_key,bounds FROM torchling_governance.a_cost_hold WHERE org=$1 AND state IN ('held','reconciling') AND (root_id=$2 OR month_key=$3)",
    [org, root, month],
  );
  const actual = await tx.actual(root, day, month, payer);
  const { alarms } = evaluate(limits, amount, actual, held.rows, root, payer, now, tx.optional);
  signal?.throwIfAborted();
  if (alarms.length)
    await tx.alert(root, alarms, limits, { operation: op, payer, day, month, at: now });
  // Return a rejection so transactional stop notifications can commit.
  if (limits.stopped || alarms.some((a) => a.level === "stop"))
    return RejectionSchema.parse({
      code: "COST_STOP",
      reason: "预算封顶或已停止",
      nextAction: "对账并由负责人解除",
      safeToRetry: false,
    });
  await client.query(
    "INSERT INTO torchling_governance.a_cost_hold(org,actor,operation_id,action,operation_digest,root_id,space_id,payer_id,run_id,reservation_digest,day_key,month_key,rate_ref,bounds,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'held')",
    [
      ...key,
      op.digest,
      root,
      tx.space,
      payer,
      tx.run,
      ref,
      day,
      month,
      RefSchema.parse(limits.rate),
      amount,
    ],
  );
  return reservation({ reservation_digest: ref });
}
export async function settle(ref: Ref, receipt: UsageReceipt, tx: BillingTx, signal?: AbortSignal) {
  const usage = UsageReceiptSchema.parse(receipt);
  signal?.throwIfAborted();
  await lock(tx, usage.rootId);
  const { client, org } = tx;
  const row = (
    await client.query<Hold>(
      "SELECT * FROM torchling_governance.a_cost_hold WHERE org=$1 AND reservation_digest=$2 FOR UPDATE",
      [org, RefSchema.parse(ref).digest],
    )
  ).rows[0];
  if (
    !row ||
    !sameRef(ref, reservation(row)) ||
    row.operation_id !== usage.operationId ||
    row.root_id !== usage.rootId ||
    row.payer_id !== tx.payer
  )
    throw conflict();
  const op = OperationSchema.parse({
    orgId: org,
    actor: row.actor,
    operationId: row.operation_id,
    action: row.action,
    rootId: row.root_id,
    digest: row.operation_digest,
  });
  if (!(await tx.authorize(op, "settle"))) throw Error("无权对账");
  if (usage.status !== "confirmed")
    return RejectionSchema.parse({
      code: "COST_UNKNOWN",
      reason: "实耗待核实，保留预留",
      nextAction: "按原请求对账",
      safeToRetry: false,
    });
  if (row.state === "settled") {
    if (row.receipt_digest !== hash(usage) && row.receipt_digest !== settlementRecord(usage))
      throw conflict();
    return usage.receiptRef;
  }
  if (
    (row.state !== "held" && row.state !== "reconciling") ||
    usage.usage.currency !== ResourcesSchema.parse(row.bounds).currency ||
    !(await tx.verify(usage, op))
  )
    throw conflict();
  const duplicate = await client.query(
    "SELECT 1 FROM torchling_governance.a_cost_hold WHERE org=$1 AND settled_usage_id=$2",
    [org, usage.receiptRef.id],
  );
  if (duplicate.rows.length) throw conflict();
  signal?.throwIfAborted();
  const saved = await client.query(
    "UPDATE torchling_governance.a_cost_hold SET state='settled',settled_usage_id=$3,receipt_digest=$4 WHERE org=$1 AND reservation_digest=$2 AND state IN ('held','reconciling')",
    [org, ref.digest, usage.receiptRef.id, settlementRecord(usage)],
  );
  if (saved.rowCount !== 1) throw conflict();
  return usage.receiptRef;
}
export function billingPorts(
  resolve: (tx: StageATx) => BillingTx,
): Pick<A2Ports, "reserve" | "settle"> {
  return {
    reserve: (root, op, bounds, tx, signal) => reserve(root, op, bounds, resolve(tx), signal),
    settle: (ref, receipt, tx, signal) => settle(ref, receipt, resolve(tx), signal),
  };
}
