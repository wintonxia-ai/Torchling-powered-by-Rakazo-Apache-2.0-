import { randomUUID } from "node:crypto";
import type { Wave5Lineage } from "../../../../../packages/contracts/src/torchling-wave5-collab.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, WorkError } from "../../routes/torchling-work/model.js";
import { bindExecution, blind } from "./collab-blind-seal.js";
import { claim } from "./collab-board.js";
import { latestRound, legacyRole, lockRound } from "./collab-config.js";
import { WaveError } from "./group-intake-bridge.js";

const normal = (s: string) =>
  typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(s);
export function assertIndependent(x: Wave5Lineage, exposed: string[] = []) {
  const family = [x.actorBotId, ...x.spawnChainBotIds];
  const deny = () => {
    throw new WaveError(
      403,
      "SELF_SIGN_OR_DISPUTE_PARTY_FORBIDDEN",
      "请指定未参与制作、争议或阅卷的独立验证成员。",
    );
  };
  if (
    !x.lineageVerified ||
    !x.authorBotIds.length ||
    ![...family, ...x.authorBotIds, ...x.disputePartyBotIds].every(normal) ||
    family.some((a) => exposed.includes(a))
  )
    deny();
  if (
    ["evaluator", "verifier", "reviewer", "arbiter"].includes(x.runRole) &&
    family.some((a) => x.authorBotIds.includes(a))
  )
    deny();
  if (
    x.runRole === "arbiter" &&
    (!x.disputeId ||
      new Set(x.disputePartyBotIds).size < 2 ||
      family.some((a) => x.disputePartyBotIds.includes(a)))
  )
    deny();
}
type Assignment = {
  dispatchId: string;
  runRole: string;
  partKey: string;
  memberBotId: string;
  required: boolean;
  inputRefs: readonly { kind: string; id: string; rev: string; digest: string }[];
};
export async function registerAttempt(ctx: Context, id: string, x: Assignment, attemptId: string) {
  const current = await latestRound(ctx, id);
  if (!current) return;
  const r = await lockRound(ctx, id, x.dispatchId);
  check(!r.expired);
  const slot = r.roles_json.find((s) => x.partKey === `r${r.round_no}__${s.slotKey}`);
  check(slot && legacyRole(slot.role) === x.runRole && slot.required === x.required, 403);
  const args = [ctx.org, ctx.spaceId, id];
  const {
    rows: [run],
  } = await ctx.tx.query<{
    parent: string | null;
    steps: number;
    parallel: number;
    lead_bot_id: string;
    attempt_no: number;
    child_run_id: string;
    delegation_id: string;
    pin: string;
  }>(
    `SELECT b."parentBotId" parent,d.lead_bot_id,a.attempt_no,a.child_run_id,a.delegation_id,
 o.revision::text pin,(SELECT count(*)::int FROM torchling_governance.a_work_delegation_attempts WHERE work_id=$3) steps,
 (SELECT count(*)::int FROM torchling_governance.a_work_delegation_attempts WHERE work_id=$3 AND state IN ('queued','accepted','running')) parallel
 FROM torchling_governance.a_work_delegation_attempts a JOIN torchling_governance.a_work_delegations d ON d.id=a.delegation_id
 JOIN public.bots b ON b.id=a.member_bot_id JOIN torchling_governance.ai_organizations o ON o.id=d.ai_org_id
 WHERE a.org=$1 AND a.space_id=$2 AND a.work_id=$3 AND a.id=$4 AND a.member_bot_id=$5 AND d.dispatch_id=$6 AND d.part_key=$7`,
    [...args, attemptId, x.memberBotId, x.dispatchId, x.partKey],
  );
  check(run && run.steps <= r.max_steps && run.parallel <= r.max_parallel);
  const { rows: history } = await ctx.tx.query<{
    actor_bot_id: string;
    run_role: string;
    slot_key: string;
    dispatch_id: string;
    author_bot_ids: string[];
    spawn_chain_bot_ids: string[];
  }>(
    `SELECT actor_bot_id,run_role,slot_key,dispatch_id,author_bot_ids,spawn_chain_bot_ids FROM torchling_governance.a_w5_collab_lineage WHERE org=$1 AND space_id=$2 AND work_id=$3`,
    args,
  );
  const producers = history.filter((h) =>
    ["author", "specialist", "explorer"].includes(h.run_role),
  );
  const authors = [
    ...new Set([
      run.lead_bot_id,
      ...producers.flatMap((h) => [h.actor_bot_id, ...h.author_bot_ids, ...h.spawn_chain_bot_ids]),
      ...(slot.role === "author" ? [x.memberBotId] : []),
    ]),
  ];
  const parties = history
    .filter((h) => ["red", "blue"].includes(h.run_role))
    .map((h) => h.actor_bot_id);
  const chain: string[] = [];
  let parent = run.parent;
  while (parent) {
    check(!chain.includes(parent) && parent !== x.memberBotId && chain.length < 32, 403);
    chain.push(parent);
    const ancestor = await ctx.tx.query<{ parent: string | null }>(
      'SELECT "parentBotId" parent FROM public.bots WHERE id=$1 AND "spaceId"=$2',
      [parent, ctx.spaceId],
    );
    check(ancestor.rows[0], 403);
    parent = ancestor.rows[0].parent;
  }
  const { rows: events } = await ctx.tx.query<{ affected_bot_id: string }>(
    "SELECT affected_bot_id FROM torchling_governance.a_w5_collab_seal_decisions WHERE org=$1 AND space_id=$2 AND work_id=$3 AND decision_kind='exposure_detected'",
    args,
  );
  const dispute = slot.role === "arbiter" ? r.id : null;
  assertIndependent(
    {
      actorBotId: x.memberBotId,
      runRole: slot.role,
      authorBotIds: authors,
      spawnChainBotIds: chain,
      disputePartyBotIds: parties,
      disputeId: dispute,
      lineageVerified: true,
    },
    events.map((e) => e.affected_bot_id),
  );
  const ref =
    x.inputRefs.find((a) => a.kind === "delegation_output") ??
    x.inputRefs.find((a) => a.kind === "work_order");
  check(ref);
  if (blind(r)) {
    check(
      !history.some(
        (h) =>
          h.dispatch_id === x.dispatchId &&
          (h.actor_bot_id === x.memberBotId ||
            h.spawn_chain_bot_ids.includes(x.memberBotId) ||
            chain.includes(h.actor_bot_id) ||
            h.spawn_chain_bot_ids.some((a) => chain.includes(a))),
      ),
      403,
    );
    check(
      x.inputRefs.every((i) => i.kind === "work_order" || i.kind === "skill"),
      403,
    );
    await ctx.tx.query(
      `INSERT INTO torchling_governance.a_w5_collab_seal_status(org,space_id,work_id,dispatch_id,round_no,slot_key,id,coordinator_user_id,member_bot_id,run_role,draft_version,lock_state)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pending')`,
      [
        ...args,
        x.dispatchId,
        r.round_no,
        slot.slotKey,
        randomUUID(),
        ctx.userId,
        x.memberBotId,
        slot.role,
        ref.rev,
      ],
    );
  }
  const keys = [...args, x.dispatchId, r.round_no, slot.slotKey];
  const {
    rows: [item],
  } = await ctx.tx.query<{
    state: string;
    board_version: number;
    claimed_by_bot_id: string | null;
  }>(
    `SELECT state,board_version,claimed_by_bot_id FROM torchling_governance.a_w5_collab_board_items WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND slot_key=$6`,
    keys,
  );
  check(item);
  if (item.state === "ready")
    await claim(ctx, id, slot.slotKey, item.board_version, x.dispatchId, x.memberBotId);
  else check(item.state === "claimed" && item.claimed_by_bot_id === x.memberBotId);
  await ctx.tx.query(
    `UPDATE torchling_governance.a_w5_collab_lineage SET is_current_attempt=false WHERE org=$1 AND space_id=$2 AND work_id=$3 AND dispatch_id=$4 AND round_no=$5 AND slot_key=$6 AND is_current_attempt`,
    keys,
  );
  await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_collab_lineage(org,space_id,work_id,dispatch_id,round_no,slot_key,id,legacy_part_key,legacy_delegation_id,legacy_attempt_id,legacy_attempt_no,child_run_id,actor_bot_id,run_role,position_version,artifact_ref,artifact_version,artifact_digest,author_bot_ids,spawn_chain_bot_ids,dispute_id,dispute_party_bot_ids,lineage_verified)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,true)`,
    [
      ...keys,
      randomUUID(),
      x.partKey,
      run.delegation_id,
      attemptId,
      run.attempt_no,
      run.child_run_id,
      x.memberBotId,
      slot.role,
      run.pin,
      ref.id,
      ref.rev,
      ref.digest,
      authors,
      chain,
      dispute,
      parties,
    ],
  );
  await bindExecution(ctx, x.memberBotId);
  return { blind: blind(r), slot: slot.slotKey, version: ref.rev };
}
export async function verifyEvidence(ctx: Context, id: string, bot?: string) {
  const {
    rows: [cfg],
  } = await ctx.tx.query<{ mechanism: string }>(
    "SELECT mechanism FROM torchling_governance.a_w5_collab_configs WHERE work_id=$1",
    [id],
  );
  if (!cfg || cfg.mechanism === "single") return;
  const r = await latestRound(ctx, id);
  check(r && ["active", "halted_converged"].includes(r.state));
  const { rows } = await ctx.tx.query<{
    slot_key: string;
    run_role: string;
    actor_bot_id: string;
    state: string;
    eligible: boolean;
    sealed: boolean;
  }>(
    `SELECT l.slot_key,l.run_role,l.actor_bot_id,a.state,
 (a.state='returned' AND a.result_receipt_id IS NOT NULL AND a.usage_state='settled' AND a.position_pin_digest IS NOT NULL AND jsonb_array_length(a.output_refs)>0 AND l.lineage_verified) eligible,
 s.lock_state='unsealed' sealed
 FROM torchling_governance.a_w5_collab_lineage l JOIN torchling_governance.a_work_delegation_attempts a ON a.id=l.legacy_attempt_id
 LEFT JOIN torchling_governance.a_w5_collab_seal_status s ON s.work_id=l.work_id AND s.dispatch_id=l.dispatch_id AND s.slot_key=l.slot_key AND s.round_no=l.round_no
 WHERE l.org=$1 AND l.space_id=$2 AND l.work_id=$3 AND l.dispatch_id=$4 AND l.round_no=$5 AND l.is_current_attempt`,
    [ctx.org, ctx.spaceId, id, r.dispatch_id, r.round_no],
  );
  const partial =
    r.mechanism === "04" &&
    r.expired &&
    r.on_gap_action === "list_uncovered" &&
    rows.some((t) => t.eligible && t.sealed && r.required_slots.includes(t.slot_key));
  for (const slot of r.required_slots) {
    const row = rows.find((t) => t.slot_key === slot);
    if (partial && !row?.sealed) continue;
    if (!row?.eligible || (blind(r) && !row.sealed))
      throw new WorkError(409, false, row?.state === "failed" ? "failed" : "evidence");
    check(
      !bot ||
        bot !== row.actor_bot_id ||
        !["verifier", "reviewer", "arbiter", "evaluator"].includes(row.run_role),
      403,
    );
  }
  return r;
}
