import type { Scope } from "@rakazo/contracts/stage-a";
import { classifyProactiveTier, humanWaitExempt } from "@rakazo/core";
import { evaluateBots } from "./eval-store.js";
import type { EvolutionDB } from "./rollout.js";
import { accessDenied } from "./rollout.js";

type Wait = {
  refKind: "decision" | "run";
  refId: string;
  sourceBotId: string;
};

type Receipt = {
  source: string;
  tier: string;
  status: string;
  gateReason: string;
  dispatchedAt: Date | null;
  releaseAt: Date;
  createdAt: Date;
};

function reason(r: Receipt, now: Date) {
  if (r.dispatchedAt && (r.dispatchedAt > now || r.dispatchedAt < r.createdAt)) return;
  if (r.status === "suppressed" && !r.dispatchedAt && r.tier !== "L2") {
    if (humanWaitExempt(r)) return "compliant_proactive_brake_cap";
    if (r.tier === "L0" && r.gateReason === "quiet_hours") return "compliant_quiet_hours_deferral";
  }
  if (classifyProactiveTier(r.source) !== r.tier) return;
  if (
    r.tier === "L2" &&
    r.gateReason === "immediate" &&
    ["decision_l2", "approval_l2", "takeover_l2", "stuck_work_l2"].includes(r.source) &&
    humanWaitExempt(r)
  )
    return "awaiting_human_decision_notified";
  // Until release a pending digest is compliant. Once due it needs a
  // dispatch receipt. An abandoned or expired queue item is not evidence.
  if (
    r.tier === "L1" &&
    r.gateReason === "buffered_quiet_hours" &&
    ((r.status === "pending" && !r.dispatchedAt && r.releaseAt > now) ||
      (humanWaitExempt(r) && r.dispatchedAt && r.dispatchedAt >= r.releaseAt))
  )
    return "compliant_quiet_hours_deferral";
}

// Called on the evaluator's tenant-bound connection. Resolve the actual
// waiting subject, not an exemption flag or timestamp supplied by a client.
export async function proactiveFairnessBridge(db: EvolutionDB, s: Scope, wait: Wait) {
  const { refKind, refId, sourceBotId } = wait;
  const params = [s.orgId, s.spaceId, s.userId, sourceBotId, refId];
  const {
    rows: [ready],
  } = await db.query<{ queue: boolean; source: boolean }>(
    `
    SELECT to_regclass('torchling_governance.a_proactive_digest_queue') IS NOT NULL queue,
      to_regclass($1) IS NOT NULL source`,
    [refKind === "decision" ? "torchling_governance.a_w5_work_decisions" : "public.runs"],
  );
  const none = { human_wait_exempt: false, reason: null } as const;
  if (!ready?.source || !ready.queue) return none;
  const {
    rows: [subject],
  } = await db.query<{ since: Date; now: Date }>(
    refKind === "decision"
      ? `
      SELECT created_at AS since,statement_timestamp() AS now
      FROM torchling_governance.a_w5_work_decisions
      WHERE org_id=$1 AND space_id=$2 AND target_user_id=$3 AND requester_bot_id=$4
        AND decision_id::text=$5 AND status='open'
        AND created_at<=statement_timestamp()-interval '24 hours'`
      : `
      SELECT r."updatedAt" AT TIME ZONE 'UTC' AS since,statement_timestamp() AS now
      FROM public.runs r JOIN public.spaces s ON s.id=r."spaceId"
      WHERE s."organizationId"=$1 AND r."spaceId"=$2 AND r."userId"=$3
        AND r."botId"=$4 AND r.id=$5 AND r.status IN ('waiting_input','waiting_takeover')
        AND r."updatedAt" <= (statement_timestamp() AT TIME ZONE 'UTC')-interval '24 hours'`,
    params,
  );
  if (!subject) return none;
  const { rows } = await db.query<Receipt>(
    `
    SELECT source_kind AS source,tier,status,gate_reason "gateReason",dispatched_at "dispatchedAt",
        release_after "releaseAt",created_at "createdAt"
    FROM torchling_governance.a_proactive_digest_queue
    WHERE org_id=$1 AND space_id=$2 AND recipient_user_id=$3 AND source_bot_id=$4
      AND ref_id=$5 AND ref_kind=$6 AND created_at BETWEEN $7 AND $8
      AND (tier <> 'L2' OR exit_bot_id IS NOT NULL)
      AND status IN ('pending','dispatched','suppressed')
    ORDER BY created_at DESC`,
    [...params, refKind, subject.since, subject.now],
  );
  for (const receipt of rows) {
    const match = reason(receipt, subject.now);
    if (match) return { human_wait_exempt: true, reason: match } as const;
  }
  return none;
}

// SQL 57 is append-only. Populate the flag on INSERT through the signed
// rollout, session and target checks already enforced by the evaluation API.
export async function recordHumanWaitCase(
  db: EvolutionDB,
  s: Scope,
  sessionId: string,
  policies: unknown,
  wait: Wait,
) {
  const evidence = await proactiveFairnessBridge(db, s, wait);
  const result = await evaluateBots(db, s, sessionId, policies, "cases", "POST", {
    subjectKind: "human_bot_collab",
    targetBotId: wait.sourceBotId,
    sourceRef: (wait.refKind === "decision" ? "task:" : "run:") + wait.refId,
    caseKind: "control",
    sanitizedInput: { summary: "等待人工决策", context: evidence.reason ?? "no_compliant_receipt" },
    expectedCriteria: ["仅在有合规提醒或受限证据时豁免"],
    humanWaitExempt: evidence.human_wait_exempt,
  });
  if (!("id" in result)) throw accessDenied();
  return { id: result.id, ...evidence };
}
