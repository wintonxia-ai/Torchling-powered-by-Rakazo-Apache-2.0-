import { randomUUID } from "node:crypto";
import type { Wave5SealProgress } from "../../../../../packages/contracts/src/torchling-wave5-collab.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import type { Round } from "./collab-config.js";
import { closeRound, latestRound, lockRound } from "./collab-config.js";
import { WaveError } from "./group-intake-bridge.js";
import { restoreWaveBase } from "./pool-role.js";
export function blind(r?: Round) {
  return r?.mechanism === "04" || r?.mechanism === "05";
}
export async function bindExecution(ctx: Context, bot: string) {
  check(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(bot), 403);
  await ctx.tx.query("SELECT set_config('app.exec_bot_id',$1,true)", [bot]);
}
type Status = {
  id: string;
  slot_key: string;
  member_bot_id: string;
  run_role: string;
  lock_state: string;
  draft_version: string;
  body_digest: string | null;
  late?: boolean;
};
async function statuses(ctx: Context, r: Round) {
  return (
    await ctx.tx.query<Status>(
      `SELECT id,slot_key,member_bot_id,run_role,lock_state,draft_version,body_digest,
 locked_at > (SELECT first.created_at+make_interval(secs=>cfg.max_duration_sec)
 FROM torchling_governance.a_w5_collab_rounds first JOIN torchling_governance.a_w5_collab_configs cfg USING(org,space_id,work_id)
 WHERE first.work_id=$3 AND first.global_round_seq=1) late FROM torchling_governance.a_w5_collab_seal_status
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 ORDER BY slot_key`,
      [ctx.org, ctx.spaceId, r.work_id, r.dispatch_id, r.round_no],
    )
  ).rows;
}
export async function sealAccess(ctx: Context, r: Round) {
  if (!blind(r) || r.state !== "active") return { canUnseal: false };
  const seats = await statuses(ctx, r);
  const version = seats[0]?.draft_version;
  if (!version?.trim() || !seats.every((s) => s.draft_version === version))
    return { canUnseal: false };
  const closed = await ctx.tx.query(
    "SELECT 1 FROM torchling_governance.a_w5_collab_seal_decisions WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND decision_kind IN ('unseal','switch_public_review')",
    [ctx.org, ctx.spaceId, r.work_id, r.dispatch_id, r.round_no],
  );
  if (closed.rowCount) return { canUnseal: false, targetVersion: version };
  try {
    selectSeals(r, seats);
    return { canUnseal: true, targetVersion: version };
  } catch (error) {
    if (!(error instanceof WaveError)) throw error;
    return { canUnseal: false, targetVersion: version };
  }
}
export async function progress(
  ctx: Context,
  id: string,
  bot?: string,
): Promise<Wave5SealProgress | null> {
  const r = await latestRound(ctx, id);
  if (!r || !blind(r)) return null;
  const seats = await statuses(ctx, r),
    requiredCount = r.required_slots.length;
  const accepted = seats.filter(
    (s) =>
      !s.late &&
      r.required_slots.includes(s.slot_key) &&
      ["locked", "unsealed"].includes(s.lock_state),
  );
  const lockedCount = accepted.length;
  if (bot) {
    const mine = seats.find((s) => s.member_bot_id === bot);
    check(mine, 403);
    return {
      workId: id,
      roundNo: r.round_no,
      mySlotKey: mine.slot_key,
      myLockState: mine.lock_state,
      myDraftVersion: mine.draft_version,
      otherLockedCount: lockedCount - Number(accepted.includes(mine)),
      otherRequiredCount: requiredCount - Number(r.required_slots.includes(mine.slot_key)),
      otherBodiesAccessible: false,
    };
  }
  const open = accepted.some((s) => s.lock_state === "unsealed");
  return {
    workId: id,
    roundNo: r.round_no,
    mechanism: r.mechanism,
    visibility: r.visibility_mode,
    sealState: open ? "unsealed" : lockedCount ? "locked" : "pending",
    lockedCount,
    requiredCount,
    bodyAccessible: open,
    progressLabel: open ? "已开封" : `封卷锁稿 ${lockedCount}/${requiredCount}`,
  };
}
// Only the runner can supply the effective child identity. Never bind a Bot
// from an HTTP body or use a human session as the seal author.
export async function sealDraft(
  ctx: Context,
  id: string,
  dispatch: string,
  slot: string,
  bot: string,
  body: string,
  version: string,
) {
  const r = await lockRound(ctx, id, dispatch);
  check(blind(r) && !r.expired && body.trim());
  const args = [ctx.org, ctx.spaceId, id, dispatch, r.round_no, slot, bot];
  const {
    rows: [seat],
  } = await ctx.tx.query<Status>(
    `SELECT id,lock_state,draft_version FROM torchling_governance.a_w5_collab_seal_status s
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND slot_key=$6 AND member_bot_id=$7
 AND lock_state='pending' AND NOT EXISTS(SELECT FROM torchling_governance.a_w5_collab_seal_decisions d WHERE d.work_id=$3 AND d.affected_bot_id=$7)
 FOR UPDATE`,
    args,
  );
  check(seat && seat.draft_version === version, 403);
  check(ctx.ring?.encryptWrites, 403);
  await bindExecution(ctx, bot);
  const digest = hash(body),
    sealed = await content(ctx, "a_w5_collab_sealed_bodies", seat.id).seal("sealed_body", body);
  check(
    (
      await ctx.tx.query(
        `INSERT INTO torchling_governance.a_w5_collab_sealed_bodies
 (org,space_id,work_id,dispatch_id,round_no,seal_status_id,author_bot_id,sealed_body,body_digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [...args.slice(0, 5), seat.id, bot, sealed, digest],
      )
    ).rowCount === 1,
  );
  check(
    (
      await ctx.tx.query(
        "UPDATE torchling_governance.a_w5_collab_seal_status SET lock_state='locked',locked_at=clock_timestamp(),body_digest=$2 WHERE id=$1 AND lock_state='pending'",
        [seat.id, digest],
      )
    ).rowCount === 1,
  );
  return { ok: true, lockState: "locked" };
}
export async function disclose(ctx: Context, id: string) {
  const { rows } = await ctx.tx.query<{
    seal_status_id: string;
    sealed_body: string;
    body_digest: string;
    slot_key: string;
  }>(
    `SELECT b.seal_status_id,b.sealed_body,b.body_digest,s.slot_key
 FROM torchling_governance.a_w5_collab_sealed_bodies b JOIN torchling_governance.a_w5_collab_seal_status s ON s.id=b.seal_status_id
 WHERE b.org=$1 AND b.space_id=$2 AND b.work_id=$3 AND s.lock_state='unsealed' ORDER BY s.slot_key`,
    [ctx.org, ctx.spaceId, id],
  );
  return Promise.all(
    rows.map(async (row) => {
      const body = await content(ctx, "a_w5_collab_sealed_bodies", row.seal_status_id).open(
        "sealed_body",
        row.sealed_body,
      );
      check(hash(body) === row.body_digest);
      return { slotKey: row.slot_key, body };
    }),
  );
}
export function selectSeals(
  r: Pick<Round, "required_slots" | "mechanism" | "expired">,
  seats: Status[],
) {
  const locked = seats.filter((s) => !s.late && s.lock_state === "locked" && s.body_digest);
  const complete = r.required_slots.every((k) => locked.some((s) => s.slot_key === k));
  if (
    !locked.length ||
    (!complete && !(r.mechanism === "04" && r.expired)) ||
    (r.mechanism === "05" &&
      (!["red", "blue"].every((role) => locked.some((s) => s.run_role === role)) ||
        new Set(locked.map((s) => s.member_bot_id)).size !== locked.length))
  )
    throw new WaveError(409, "SEAL_QUORUM_INCOMPLETE", "缺少合格独立判断，暂不可开封。", {
      statusLabel: "缺独立判断",
    });
  return locked;
}
export async function decideSeals(
  ctx: Context,
  id: string,
  dispatch: string,
  kind: "unseal" | "switch_public_review" | "exposure_detected",
  version: string,
  exposure?: { bot: string; channel: string },
) {
  const r = await lockRound(ctx, id, dispatch);
  check(blind(r));
  const seats = await statuses(ctx, r);
  const picks = kind === "unseal" ? selectSeals(r, seats) : [];
  check(seats.every((s) => s.draft_version === version));
  const decision = randomUUID();
  const args = [ctx.org, ctx.spaceId, id, dispatch, r.round_no];
  if (kind === "exposure_detected") {
    const target = seats.find((s) => s.member_bot_id === exposure?.bot);
    check(target && exposure && ["locked", "pending"].includes(target.lock_state), 400);
    if (target.lock_state === "locked") await ctx.tx.query("SET LOCAL ROLE rakazo_w5_seal_closer");
    check(
      (
        await ctx.tx.query(
          `UPDATE torchling_governance.a_w5_collab_seal_status SET lock_state='disqualified_exposed'${target.lock_state === "pending" ? ",body_digest=$2" : ""} WHERE id=$1`,
          target.lock_state === "pending" ? [target.id, hash("exposed", target.id)] : [target.id],
        )
      ).rowCount === 1,
    );
    await restoreWaveBase(ctx.tx);
  }
  check(
    (
      await ctx.tx.query(
        `INSERT INTO torchling_governance.a_w5_collab_seal_decisions
 (org,space_id,work_id,dispatch_id,round_no,id,decision_kind,included_seal_status_ids,locked_digests,target_version,coordinator_actor_id,affected_bot_id,exposure_channel)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          ...args,
          decision,
          kind,
          picks.map((s) => s.id),
          JSON.stringify(Object.fromEntries(picks.map((s) => [s.id, s.body_digest]))),
          version,
          ctx.userId,
          exposure?.bot ?? null,
          exposure?.channel ?? null,
        ],
      )
    ).rowCount === 1,
  );
  if (kind === "switch_public_review") await closeRound(ctx, r, "stop");
  if (picks.length) {
    await ctx.tx.query("SET LOCAL ROLE rakazo_w5_seal_closer");
    check(
      (
        await ctx.tx.query(
          "UPDATE torchling_governance.a_w5_collab_seal_status SET lock_state='unsealed',unseal_decision_id=$1 WHERE id=ANY($2::uuid[]) AND lock_state='locked'",
          [decision, picks.map((s) => s.id)],
        )
      ).rowCount === picks.length,
    );
    await restoreWaveBase(ctx.tx);
  }
  const uncoveredGaps =
    kind === "unseal" ? r.required_slots.filter((k) => !picks.some((s) => s.slot_key === k)) : [];
  return {
    ok: true,
    decisionId: decision,
    decisionKind: kind,
    unsealedCount: picks.length,
    uncoveredGaps,
  };
}
