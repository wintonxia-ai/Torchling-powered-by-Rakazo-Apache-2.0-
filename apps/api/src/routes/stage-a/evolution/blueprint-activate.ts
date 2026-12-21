import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import { assertLibrarySeat } from "@rakazo/db";
import {
  accessDenied,
  bindScope,
  disabled,
  drift,
  evolutionDigest,
  evolutionRollout,
  evolutionTeam,
} from "@rakazo/db/stage-a";
import type { submitBlueprint } from "../../torchling-org/public-library/workflow.js";
import type { Facts } from "./audit.js";
import { capture, verifyPublished } from "./audit.js";
import { preparePosition } from "./position-apply.js";
import type { Apply, ProposalApply, Stored } from "./schemas.js";
import { auditSummary, isLegacyApply, recompute, transactionAdapter } from "./schemas.js";
import { prepareWorkflow } from "./workflow-apply.js";

type Plan = Extract<Awaited<ReturnType<typeof submitBlueprint>>, { active: false }>;

async function audit({ s, db, requestId, row }: Apply, accepted: Facts) {
  const key = [s.orgId, s.spaceId, s.threadId],
    eventId = randomUUID();
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify(key)]);
  const written = await db.query(
    `INSERT INTO torchling_governance.a_event
 (org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,rev_before,rev_after,digest,detail_ref,recipient_ref,permitted_diff)
 SELECT $1,$2,$3,n.seq+x.part,x.id,$4,x.kind,$5,$6,$7::bigint,$14::bigint,$8,x.detail,$5,CASE WHEN x.part=1 THEN $9::text END
 FROM (SELECT coalesce(max(seq),0) AS seq FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3) n
 CROSS JOIN (VALUES(1,$10::uuid,'confirm',$11::text),(2,$12::uuid,'notice',$13::text)) x(part,id,kind,detail) RETURNING event_id`,
    [
      ...key,
      requestId,
      s.userId,
      accepted.objectRef,
      accepted.before,
      accepted.digest,
      auditSummary(row),
      eventId,
      row.id,
      randomUUID(),
      "evo_" + row.kind,
      accepted.after,
    ],
  );
  if (written.rowCount !== 2) throw drift();
  return eventId;
}

async function confirm(c: Apply) {
  const { db, s, row, decisionId, requestId } = c;
  const prepared = row.kind === "position" ? preparePosition(c) : await prepareWorkflow(c);
  const proof = await capture(c, prepared);
  const eventId = await audit(c, proof);
  const state = "confirmed";
  const r = prepared.review;
  const readback = { ...prepared.readback, audit: proof };
  const saved = await db.query(
    `INSERT INTO torchling_governance.a_evolution_decisions
 (id,proposal_id,org,space_id,ai_org_id,actor_id,decision,request_id,diff_digest,scope_expansion_confirmed,audit_event_id,
 review_decision_id,review_basis_digest,review_preview_digest,workflow_target_id,workflow_target_edition,workflow_target_version,workflow_content_digest,
 result_ref,rollback_revision,readback_json,reason,scope_kind,proposal_kind)
 VALUES($1::uuid,$2::uuid,$3,$4,$5::uuid,$6,$7,$8::uuid,$9,$10,$11::uuid,$12,$13,$14,$15::uuid,$16::int,$17::int,$18,$19,$20,$21::jsonb,$22,$23,$24) RETURNING id`,
    [
      decisionId,
      row.id,
      s.orgId,
      s.spaceId,
      row.ai_org_id,
      s.userId,
      state,
      requestId,
      row.diff_digest,
      false,
      eventId,
      r?.id ?? null,
      r?.basis_digest ?? null,
      r?.preview_digest ?? null,
      r?.workflowId ?? null,
      r?.edition ?? null,
      r?.version ?? null,
      r?.contentDigest ?? null,
      prepared.resultRef ?? null,
      prepared.rollbackRevision ?? null,
      JSON.stringify({ receipt: readback, rollbackSnapshot: prepared.rollbackSnapshot }),
      "",
      row.scope_kind ?? "ai_org",
      row.kind,
    ],
  );
  if (saved.rowCount !== 1) throw drift();
  await prepared.publish(eventId);
  await verifyPublished(c, proof);
  const closed = await db.query(
    "UPDATE torchling_governance.a_evolution_proposals SET state=$2,updated_at=clock_timestamp() WHERE id=$1::uuid AND state='pending' RETURNING id",
    [row.id, state],
  );
  if (closed.rowCount !== 1) throw drift();
  await db.query("SELECT pg_notify('a_live',$1)", [eventId]);
}
export async function activateBlueprintInEvolutionTx(evolutionDb: PrismaClient, plan: Plan) {
  const { s, session, policies, proposals } = plan;
  return evolutionDb.$transaction(
    async (tx) => {
      const db = transactionAdapter(tx);
      await tx.$executeRawUnsafe("SET LOCAL TIME ZONE 'UTC'");
      await bindScope(db, s);
      if (
        !(
          await db.query(
            "SELECT 1 WHERE current_user=session_user AND current_user='rakazo_stage_a_evolution'",
          )
        ).rowCount
      )
        throw accessDenied();
      const team = await evolutionTeam(db, s, { sessionId: session.sessionId, lock: true });
      if (
        team.revoked ||
        team.id !== plan.team.id ||
        team.leader !== s.botId ||
        team.thread !== s.threadId ||
        team.revision !== plan.team.revision ||
        team.member_revision !== plan.team.member_revision
      )
        throw accessDenied();
      const allowed = await evolutionRollout(db, s, team.id, policies);
      for (const item of proposals) {
        if (!allowed.includes(item.kind)) throw disabled();
        const row = (
          await db.query<Stored>(
            "SELECT * FROM torchling_governance.a_evolution_proposals WHERE id=$1::uuid AND org=$2 AND space_id=$3 AND ai_org_id=$4::uuid AND owner_id=$5 AND state='pending' AND expires_at>clock_timestamp() FOR UPDATE",
            [item.id, s.orgId, s.spaceId, team.id, s.userId],
          )
        ).rows[0];
        if (!row) {
          const confirmed = await db.query(
            "SELECT 1 FROM torchling_governance.a_evolution_proposals WHERE id=$1::uuid AND ai_org_id=$2::uuid AND owner_id=$3 AND state='confirmed'",
            [item.id, team.id, s.userId],
          );
          if (confirmed.rowCount === 1) continue;
          throw drift();
        }
        if (
          row.kind !== item.kind ||
          row.scope_kind !== "ai_org" ||
          row.proposer_bot_id !== team.leader ||
          row.thread_id !== team.thread ||
          row.required_approver_id !== s.userId ||
          row.original_human_id !== s.userId ||
          row.requires_scope_expansion ||
          row.payload_digest !== evolutionDigest(item.input)
        )
          throw accessDenied();
        const context = { db, s, team, policies, confirmation: true };
        const c: ProposalApply = {
          ...context,
          session,
          tx,
          row,
          plan: await recompute(context, row),
          decisionId: randomUUID(),
          requestId: randomUUID(),
        };
        if (!isLegacyApply(c)) throw drift();
        await confirm(c);
      }
      await assertLibrarySeat(db, s, plan.bindings);
      const head = (
        await db.query<{ version: number }>(
          "SELECT version FROM torchling_governance.ai_org_internal_workflows WHERE team=$1::uuid AND workflow_id=team ORDER BY edition DESC LIMIT 1",
          [team.id],
        )
      ).rows[0];
      if (!head) throw drift();
      return head.version;
    },
    { timeout: 30000 },
  );
}
