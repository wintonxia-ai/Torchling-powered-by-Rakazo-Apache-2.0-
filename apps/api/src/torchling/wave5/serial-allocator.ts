import { randomUUID } from "node:crypto";
import type { Context } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";

type Kind = "goal" | "task";
export function displayCode(kind: Kind, n: number) {
  check(Number.isSafeInteger(n) && n > 0 && n <= 2147483647, 400);
  return (kind === "task" ? "T-" : "G-") + String(n).padStart(3, "0");
}
export async function gate(ctx: Context, key: string) {
  await ctx.tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [key]);
}
export async function lockSerial(ctx: Context, kind: Kind) {
  await gate(ctx, `w5:serial:${ctx.org}:${kind}`);
  const args = [ctx.org, kind];
  await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_serial_counters(org,object_type) VALUES($1,$2) ON CONFLICT DO NOTHING`,
    args,
  );
  const lock = await ctx.tx.query(
    "SELECT next_serial FROM torchling_governance.a_w5_serial_counters WHERE org=$1 AND object_type=$2 FOR UPDATE",
    args,
  );
  check(lock.rowCount === 1);
}
export async function allocateLocked(
  ctx: Context,
  kind: Kind,
  binding: { intentId: string } | { objectId: string },
) {
  const { org, spaceId, tx, userId } = ctx;
  const {
    rows: [counter],
  } = await tx.query<{ n: number }>(
    `UPDATE torchling_governance.a_w5_serial_counters SET next_serial=next_serial+1,updated_at=clock_timestamp()
 WHERE org=$1 AND object_type=$2 RETURNING next_serial-1 AS n`,
    [org, kind],
  );
  check(counter);
  const n = counter.n,
    code = displayCode(kind, n);
  const saved = await tx.query(
    `INSERT INTO torchling_governance.a_w5_serial_registry
 (id,org,space_id,object_type,serial_no,display_code,object_id,intent_id,status,allocated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      randomUUID(),
      org,
      spaceId,
      kind,
      n,
      code,
      "objectId" in binding ? binding.objectId : null,
      "intentId" in binding ? binding.intentId : null,
      "intentId" in binding ? "reserved" : "active",
      userId,
    ],
  );
  check(saved.rowCount === 1);
  return { n, code };
}
export async function settleReservation(ctx: Context, intentId: string, workId: string | null) {
  const {
    rows: [row],
  } = await ctx.tx.query<{ n: number; code: string }>(
    `UPDATE torchling_governance.a_w5_serial_registry SET status=$5,object_id=$6,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND allocated_by=$3 AND intent_id=$4 AND status='reserved' AND object_type='task'
 RETURNING serial_no n,display_code code`,
    [ctx.org, ctx.spaceId, ctx.userId, intentId, workId ? "active" : "cancelled", workId],
  );
  check(row && row.code === displayCode("task", row.n));
  return row;
}
