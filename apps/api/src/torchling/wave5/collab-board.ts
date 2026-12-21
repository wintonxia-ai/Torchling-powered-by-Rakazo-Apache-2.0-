import type { Context } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";
import { lockRound } from "./collab-config.js";
import { WaveError } from "./group-intake-bridge.js";
export async function board(ctx: Context, id: string) {
  return (
    await ctx.tx.query(
      `SELECT b.slot_key "slotKey",b.title,b.depends_on_slots "dependsOnSlots",b.board_version "boardVersion",b.state,
 CASE WHEN b.unsealed_decision_id IS NOT NULL THEN b.unsealed_output_ref END "outputRef"
 FROM torchling_governance.a_w5_collab_board_items b WHERE b.org=$1 AND b.space_id=$2 AND b.work_id=$3
 AND b.round_no=(SELECT max(round_no) FROM torchling_governance.a_w5_collab_rounds WHERE work_id=$3)
 ORDER BY b.slot_key`,
      [ctx.org, ctx.spaceId, id],
    )
  ).rows;
}
export async function claim(
  ctx: Context,
  id: string,
  slot: string,
  version: number,
  dispatch: string,
  bot: string,
) {
  const r = await lockRound(ctx, id, dispatch);
  check(!r.expired);
  const args = [ctx.org, ctx.spaceId, id, dispatch, r.round_no, slot];
  const {
    rows: [item],
  } = await ctx.tx.query<{ board_version: number; state: string }>(
    `SELECT board_version,state FROM torchling_governance.a_w5_collab_board_items
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND slot_key=$6 FOR UPDATE`,
    args,
  );
  check(item, 404);
  if (item.board_version !== version || item.state !== "ready")
    throw new WaveError(409, "BOARD_ITEM_CLAIMED", "分工版本已变更，请刷新后重试。", {
      slotKey: slot,
      currentBoardVersion: item.board_version,
    });
  const changed = await ctx.tx.query(
    `UPDATE torchling_governance.a_w5_collab_board_items SET state='claimed',claimed_at=clock_timestamp(),claimed_by_bot_id=$7,board_version=board_version+1,updated_at=now()
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND slot_key=$6 AND state='ready' AND board_version=$8`,
    [...args, bot, version],
  );
  check(changed.rowCount === 1);
  return { ok: true, slotKey: slot, boardVersion: version + 1 };
}
export async function finishSlot(
  ctx: Context,
  id: string,
  dispatch: string,
  slot: string,
  bot: string,
) {
  const args = [ctx.org, ctx.spaceId, id, dispatch];
  check(
    (
      await ctx.tx.query(
        `UPDATE torchling_governance.a_w5_collab_board_items SET state='done',claimed_by_bot_id=NULL,board_version=board_version+1,updated_at=now()
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND slot_key=$5 AND claimed_by_bot_id=$6 AND state='claimed'`,
        [...args, slot, bot],
      )
    ).rowCount === 1,
  );
  await ctx.tx.query(
    `UPDATE torchling_governance.a_w5_collab_board_items b SET state='ready',board_version=board_version+1
 WHERE b.org=$1 AND b.space_id=$2 AND b.work_id=$3 AND b.dispatch_id=$4 AND state='blocked' AND NOT EXISTS(
 SELECT FROM unnest(b.depends_on_slots) s WHERE NOT EXISTS(SELECT FROM torchling_governance.a_w5_collab_board_items p
 WHERE p.work_id=b.work_id AND p.dispatch_id=b.dispatch_id AND p.slot_key=s AND p.state='done'))`,
    args,
  );
}
