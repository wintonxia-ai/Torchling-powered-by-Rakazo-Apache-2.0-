import { ciphertextKeyId, decryptText, encryptText } from "@rakazo/db";
import { taskGate } from "../../torchling/wave5/object-grants.js";
import { isWave5, workReader } from "./access.js";
import type { ConfirmedOrder, Context, Ref, Result } from "./model.js";
import { check, WorkError } from "./model.js";

type Table =
  | "quick_work"
  | "native_events"
  | "event_invite_outbox"
  | "a_w5_collab_sealed_bodies"
  | "a_w5_work_supplements"
  | "workbench_turns"
  | "goals"
  | "goal_notes"
  | "work_orders"
  | "work_deliveries"
  | "a_work_delegations"
  | "a_work_delegation_attempts"
  | "work_reviews";

export function content(
  { ring, spaceId, org }: Pick<Context, "ring" | "spaceId" | "org">,
  table: Table,
  rowId: string,
) {
  const location = (column: string) => ({
    table,
    column,
    rowId,
    owner: JSON.stringify([org, spaceId]),
  });
  return {
    async seal(column: string, value: string) {
      // Escape plaintext that could otherwise be confused with a sealed value.
      if (!ring?.encryptWrites)
        return ciphertextKeyId(value) || value.startsWith("\\") ? `\\${value}` : value;
      return encryptText(await ring.current(spaceId), location(column), value);
    },
    async open(column: string, value: string) {
      const keyId = ciphertextKeyId(value);
      if (!keyId) return value.startsWith("\\") ? value.slice(1) : value;
      const key = await ring?.byId(keyId);
      if (!key || key.spaceId !== spaceId) throw new Error("Invalid work content key");
      return decryptText(key, location(column), value);
    },
  };
}

export async function loadOrderReadOnly(ctx: Context, id: string) {
  const {
    rows: [work],
  } = await ctx.tx.query<ConfirmedOrder>(
    `SELECT * FROM torchling_governance.work_orders
 WHERE org=$1 AND space_id=$2 AND ${workReader} AND id=$4 AND showcase_archived_at IS NULL`,
    [ctx.org, ctx.spaceId, ctx.userId, id],
  );
  check(work, 404);
  return work;
}
export async function loadOrder(ctx: Context, id: string, write: boolean) {
  const { tx, org, spaceId, userId } = ctx;
  if (write && isWave5(ctx)) await taskGate(ctx, id);
  const {
    rows: [work],
  } = await tx.query<ConfirmedOrder>(
    `SELECT * FROM torchling_governance.work_orders
      WHERE org=$1 AND space_id=$2 AND (creator_id=$3 OR reviewer_id=$3) AND id=$4
      FOR ${write ? "UPDATE" : "SHARE"}`,
    [org, spaceId, userId, id],
  );
  check(work, 404);
  if (write && isWave5(ctx) && work.creator_id === userId) {
    const ext = await tx.query(
      "SELECT work_id FROM torchling_governance.a_w5_work_extensions WHERE org=$1 AND space_id=$2 AND work_id=$3 FOR UPDATE",
      [org, spaceId, id],
    );
    check(ext.rowCount === 1);
  }
  return work;
}

type Receipt = Result & { actor_id: string; actor_is_bot: boolean; command_hash: string };

export async function receipt(
  ctx: Context,
  workId: string,
  requestId: string,
  digest: string,
  bot?: Ref,
): Promise<Result | null> {
  const { tx, org, spaceId, userId } = ctx;
  const {
    rows: [prior],
  } = await tx.query<Receipt>(
    `SELECT actor_id,actor_is_bot,command_hash,revision,state,action,delivery_id AS "deliveryId"
       FROM torchling_governance.work_events
      WHERE org=$1 AND space_id=$2 AND work_id=$3 AND request_id=$4`,
    [org, spaceId, workId, requestId],
  );
  if (!prior) return null;
  check(prior.actor_is_bot === !!bot && prior.actor_id === (bot?.id ?? userId));
  if (prior.command_hash !== digest) throw new WorkError(409, false, "reused");
  return {
    workId,
    revision: prior.revision,
    state: prior.state,
    action: prior.action,
    deliveryId: prior.deliveryId,
    replayed: true,
  };
}

export async function record(
  ctx: Context,
  requestId: string,
  digest: string,
  result: Result,
  reviewer: Ref,
  previous?: Ref,
  bot?: Ref,
) {
  const { tx, org, spaceId, me } = ctx;
  const actor = bot ?? me;
  const saved = await tx.query(
    `INSERT INTO torchling_governance.work_events
       (org,space_id,work_id,revision,request_id,command_hash,actor_id,actor_name,action,state,
        delivery_id,previous_reviewer_id,previous_reviewer_name,reviewer_id,reviewer_name,actor_is_bot)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      org,
      spaceId,
      result.workId,
      result.revision,
      requestId,
      digest,
      actor.id,
      actor.name,
      result.action,
      result.state,
      result.deliveryId,
      previous?.id ?? null,
      previous?.name ?? null,
      reviewer.id,
      reviewer.name,
      !!bot,
    ],
  );
  check(saved.rowCount === 1);
  return result;
}
