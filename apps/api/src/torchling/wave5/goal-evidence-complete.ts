import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { z } from "zod";
import type {
  Wave5CompletionSnapshot,
  Wave5GoalComplete,
  Wave5GoalEvidence,
  wave5Verification,
  wave5Withdraw,
} from "../../../../../packages/contracts/src/torchling-wave5-goals.js";
import { workReader } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import { goalGate, lockGoalExtension } from "./goal-criteria.js";
import { WaveError } from "./group-intake-bridge.js";
import { taskGate } from "./object-grants.js";
import { restoreWaveBase } from "./pool-role.js";
import { refreshReminders } from "./reminder-scheduler.js";

export type VerifyArtifact = (
  ctx: Context,
  proof: Pick<Wave5GoalEvidence, "artifactRef" | "artifactVersion" | "contentDigest">,
) => Promise<boolean>;
type Fact = Wave5GoalEvidence & { bot?: string; actor: string };
type Evidence = Fact & {
  evidenceId: string;
  evidenceVersion: number;
  withdrawn: boolean;
  decision: string | null;
  decisionVersion: number;
  verificationId: string;
};
function stale(reason: string): never {
  throw new WaveError(
    409,
    "GOAL_COMPLETION_PRECONDITION_FAILED",
    "条件或交付版本已变化，请重新核对。",
    { reason, goalCompleted: false },
  );
}
async function goal(ctx: Context, id: string) {
  const {
    rows: [row],
  } = await ctx.tx.query<{
    revision: number;
    status: string;
    criteria_version: number;
    goal_no: string;
    permissions: string[];
    owner_id: string;
    thread_id: string | null;
    date_version: number;
  }>(
    `SELECT g.revision,g.status,e.criteria_version,e.goal_no,e.date_version,g.owner_id,
 (SELECT t.id FROM public.threads t WHERE t."spaceId"=g.space_id AND t."botId"=g.bot_id AND t."userId"=$4 AND g.owner_id=$4) thread_id,
 ARRAY(SELECT permission FROM torchling_governance.a_w5_object_grants WHERE object_type='goal' AND object_id=g.id AND grantee_user_id=$4 AND revoked_at IS NULL) permissions
 FROM torchling_governance.goals g JOIN torchling_governance.a_w5_goal_extensions e ON e.goal_id=g.id WHERE g.org=$1 AND g.space_id=$2 AND g.id=$3 AND e.goal_status<>'archived'`,
    [ctx.org, ctx.spaceId, id, ctx.userId],
  );
  check(row, 404);
  return row;
}
async function writable(ctx: Context, id: string) {
  await goalGate(ctx, id);
  const g = await goal(ctx, id);
  check(g.status === "active");
  return g;
}
// The database supplies the proof, including exact artifact identity. A user
// supplied hash alone never establishes access to a file.
async function proofVersion(
  ctx: Context,
  e: Fact,
  verify?: VerifyArtifact,
  submitted = false,
): Promise<string | undefined> {
  const { tx, org, spaceId, userId } = ctx;
  if (e.bot) {
    const delegation = await tx.query(
      `SELECT 1 FROM torchling_governance.a_work_delegations wd JOIN torchling_governance.a_work_delegation_attempts da
 ON da.delegation_id=wd.id AND da.attempt_no=wd.active_attempt_no AND da.id=$5
 WHERE wd.org=$1 AND wd.space_id=$2 AND wd.work_id=$3 AND wd.dispatch_id=$4 AND wd.actor_id=$6 AND wd.member_bot_id=$7
 AND wd.state IN ('accepted','running','returned') AND da.state IN ('accepted','running','returned')`,
      [org, spaceId, e.sourceWorkId, e.sourceDispatchId, e.sourceAttemptId, e.actor, e.bot],
    );
    if (delegation.rowCount !== 1) return;
  }
  if (e.sourceDeliveryId) {
    const {
      rows: [dv],
    } = await tx.query<{ version: string }>(
      `SELECT dv.version FROM torchling_governance.work_orders JOIN torchling_governance.work_deliveries dv ON dv.work_id=work_orders.id
 AND dv.org=work_orders.org AND dv.space_id=work_orders.space_id AND dv.id=work_orders.current_delivery_id
 WHERE work_orders.org=$1 AND work_orders.space_id=$2 AND ${workReader.replace("reviewer_id=", "work_orders.reviewer_id=")} AND work_orders.id=$4 AND dv.id=$5
 AND dv.manifest_hash=$6 AND length(btrim($7::text))>0 AND coalesce(dv.artifact_id,'delivery:'||dv.id::text)=$7`,
      [org, spaceId, userId, e.sourceWorkId, e.sourceDeliveryId, e.contentDigest, e.artifactRef],
    );
    if (!dv) return;
    // Only compare user input to the authorized, decrypted delivery. RLS and
    // every subsequent check pin the original stored value byte for byte.
    const version = submitted
      ? await content(ctx, "work_deliveries", e.sourceDeliveryId).open("version", dv.version)
      : dv.version;
    return version === e.artifactVersion ? dv.version : undefined;
  }
  if (e.sourceCwfDeliveryId) {
    return (
      await tx.query(
        `SELECT 1 FROM torchling_governance.a_cross_org_run_deliveries dd JOIN torchling_governance.a_cross_org_run_delivery_payloads dp ON dp.org=dd.org AND dp.delivery_id=dd.id
 WHERE dd.org=$1 AND dd.target_space_id=$2 AND dd.id=$3 AND dd.delivery_state='delivered' AND dd.approval_state IN ('not_required','approved')
 AND dp.artifact_version::text=$4 AND dp.artifact_hash=$5 AND dp.delivered_payload_json->>'artifactRef'=$6`,
        [org, spaceId, e.sourceCwfDeliveryId, e.artifactVersion, e.contentDigest, e.artifactRef],
      )
    ).rowCount === 1
      ? e.artifactVersion
      : undefined;
  }
  return !e.bot && verify && (await verify(ctx, e)) ? e.artifactVersion : undefined;
}
export async function trustedArtifact(ctx: Context, e: Fact, verify?: VerifyArtifact) {
  return (await proofVersion(ctx, e, verify)) !== undefined;
}
async function latest(ctx: Context, id: string, v: number) {
  return (
    await ctx.tx.query<Evidence>(
      `SELECT DISTINCT ON (e.criterion_id)
 e.criterion_id "criterionId",e.id "evidenceId",e.evidence_version "evidenceVersion",e.source_work_id "sourceWorkId",
 e.source_delivery_id "sourceDeliveryId",e.source_cwf_delivery_id "sourceCwfDeliveryId",e.source_attempt_id "sourceAttemptId",e.source_dispatch_id "sourceDispatchId",
 e.artifact_version "artifactVersion",e.artifact_ref "artifactRef",e.content_digest "contentDigest",
 CASE WHEN e.submitter_kind='bot' THEN e.submitter_id END bot,coalesce(e.delegated_by_user_id,e.submitter_id) actor,
 w.id IS NOT NULL withdrawn,d.decision,d.decision_version "decisionVersion",d.id "verificationId"
 FROM torchling_governance.a_w5_goal_evidence e LEFT JOIN torchling_governance.a_w5_goal_evidence_withdrawals w ON w.evidence_id=e.id
 LEFT JOIN torchling_governance.a_w5_goal_verifications d ON d.evidence_id=e.id
 WHERE e.goal_id=$1 AND e.criteria_version=$2 ORDER BY e.criterion_id,e.evidence_version DESC,d.decision_version DESC`,
      [id, v],
    )
  ).rows;
}
// Existing append-only IDs serve as durable request receipts. The goal gate
// serializes lookup and insert. Scope and payload use separate digest slices.
export function evidenceReceipt(
  ctx: Context,
  id: string,
  action: string,
  key: string,
  payload: unknown,
) {
  const scope = hash("w5-ev", ctx.org, ctx.spaceId, ctx.userId, id, action, key);
  const hex =
    scope.slice(0, 12) +
    "8" +
    scope.slice(12, 15) +
    "8" +
    scope.slice(15, 20) +
    hash(payload).slice(0, 10);
  const uuid = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return { uuid, prefix: uuid.slice(0, -10) };
}
async function prior(
  ctx: Context,
  id: string,
  action: "submit" | "withdraw",
  key: string | undefined,
  payload: unknown,
) {
  if (!key) return { uuid: randomUUID() };
  await goalGate(ctx, id);
  const { uuid, prefix } = evidenceReceipt(ctx, id, action, key, payload);
  const table =
    action === "submit"
      ? "torchling_governance.a_w5_goal_evidence"
      : "torchling_governance.a_w5_goal_evidence_withdrawals";
  const {
    rows: [old],
  } = await ctx.tx.query(
    `SELECT ${action === "submit" ? "id,criterion_id,criteria_version,artifact_ref,artifact_version,content_digest,source_work_id,source_delivery_id,source_cwf_delivery_id,source_attempt_id,source_dispatch_id,submitter_id,evidence_version" : "id,evidence_id,evidence_version,reason,withdrawn_by"} FROM ${table} WHERE org=$1 AND space_id=$2 AND goal_id=$3 AND left(id::text,26)=$4`,
    [ctx.org, ctx.spaceId, id, prefix],
  );
  if (old && old.id !== uuid)
    throw new WaveError(409, "IDEMPOTENCY_CONFLICT", "该请求标识已用于不同内容。");
  return { uuid, old };
}
export async function submitEvidence(
  ctx: Context,
  id: string,
  e: Wave5GoalEvidence,
  bot?: string,
  verify?: VerifyArtifact,
  key?: string,
) {
  const { uuid: eid, old } = await prior(ctx, id, "submit", key, [e, bot]);
  if (old) {
    const version = old.source_delivery_id
      ? await content(ctx, "work_deliveries", old.source_delivery_id).open(
          "version",
          old.artifact_version,
        )
      : old.artifact_version;
    check(
      isDeepStrictEqual(
        [
          old.criterion_id,
          old.criteria_version,
          old.artifact_ref,
          version,
          old.content_digest,
          old.source_work_id,
          old.source_delivery_id,
          old.source_cwf_delivery_id,
          old.source_attempt_id,
          old.source_dispatch_id,
          old.submitter_id,
        ],
        [
          e.criterionId,
          e.criteriaVersion,
          e.artifactRef,
          e.artifactVersion,
          e.contentDigest,
          e.sourceWorkId ?? null,
          e.sourceDeliveryId ?? null,
          e.sourceCwfDeliveryId ?? null,
          e.sourceAttemptId ?? null,
          e.sourceDispatchId ?? null,
          bot ?? ctx.userId,
        ],
      ),
    );
    return { ok: true, evidenceId: eid, evidenceVersion: old.evidence_version };
  }
  const g = await writable(ctx, id);
  check(g.criteria_version === e.criteriaVersion);
  check(!!e.sourceDispatchId === !!bot, 403);
  if (e.sourceWorkId) await taskGate(ctx, e.sourceWorkId);
  const { tx, userId, org, spaceId } = ctx;
  if (bot) await tx.query("SELECT set_config('app.exec_bot_id',$1,true)", [bot]);
  const storedVersion = await proofVersion(ctx, { ...e, actor: userId, bot }, verify, true);
  check(storedVersion, 403);

  const {
    rows: [saved],
  } = await tx.query(
    `INSERT INTO torchling_governance.a_w5_goal_evidence
 (org,space_id,goal_id,criteria_version,criterion_id,id,evidence_version,source_work_id,source_dispatch_id,source_attempt_id,source_delivery_id,source_cwf_delivery_id,artifact_ref,artifact_version,content_digest,submitter_kind,submitter_id,delegated_by_user_id)
 SELECT $1,$2,$3,$4,$5,$6,coalesce(max(evidence_version),0)+1,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17 FROM torchling_governance.a_w5_goal_evidence WHERE criterion_id=$5 RETURNING evidence_version`,
    [
      org,
      spaceId,
      id,
      e.criteriaVersion,
      e.criterionId,
      eid,
      e.sourceWorkId,
      e.sourceDispatchId,
      e.sourceAttemptId,
      e.sourceDeliveryId,
      e.sourceCwfDeliveryId,
      e.artifactRef,
      storedVersion,
      e.contentDigest,
      bot ? "bot" : "human",
      bot ?? userId,
      bot ? userId : null,
    ],
  );
  check(saved);
  return { ok: true, evidenceId: eid, evidenceVersion: saved.evidence_version };
}
export async function withdrawEvidence(
  ctx: Context,
  id: string,
  eid: string,
  x: z.infer<typeof wave5Withdraw>,
  key?: string,
) {
  const { uuid, old } = await prior(ctx, id, "withdraw", key, [eid, x]);
  if (old) {
    check(
      old.evidence_id === eid &&
        old.evidence_version === x.evidenceVersion &&
        old.reason === x.reason &&
        old.withdrawn_by === ctx.userId,
    );
    return { ok: true };
  }
  const g = await writable(ctx, id);
  const saved = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_goal_evidence_withdrawals(id,org,space_id,goal_id,criteria_version,criterion_id,evidence_id,evidence_version,withdrawn_by,reason)
 SELECT $1,org,space_id,goal_id,criteria_version,criterion_id,id,evidence_version,$2,$3 FROM torchling_governance.a_w5_goal_evidence WHERE goal_id=$4 AND id=$5 AND evidence_version=$6 AND criteria_version=$7`,
    [uuid, ctx.userId, x.reason, id, eid, x.evidenceVersion, g.criteria_version],
  );
  check(saved.rowCount === 1);
  return { ok: true };
}
export async function verifyEvidenceDecision(
  ctx: Context,
  id: string,
  x: z.infer<typeof wave5Verification>,
  verify?: VerifyArtifact,
) {
  const g = await writable(ctx, id);
  check(g.permissions.includes("goal_evidence_verify"), 403);
  const e = (await latest(ctx, id, g.criteria_version)).find((y) => y.evidenceId === x.evidenceId);
  check(e && !e.withdrawn && e.evidenceVersion === x.evidenceVersion);
  if (e.sourceWorkId) await taskGate(ctx, e.sourceWorkId);
  check(await trustedArtifact(ctx, e, verify), 403);
  const version = (e.decisionVersion ?? 0) + 1,
    verificationId = randomUUID();
  await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_goal_verifications(id,org,space_id,goal_id,criteria_version,criterion_id,evidence_id,evidence_version,decision_version,decision,reason,verified_by,request_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      verificationId,
      ctx.org,
      ctx.spaceId,
      id,
      g.criteria_version,
      e.criterionId,
      e.evidenceId,
      e.evidenceVersion,
      version,
      x.decision,
      x.reason,
      ctx.userId,
      x.requestId,
    ],
  );
  return { ok: true, verificationId, decisionVersion: version };
}
export async function readiness(
  ctx: Context,
  id: string,
  verify?: VerifyArtifact,
  forCommit = false,
) {
  const g = await goal(ctx, id),
    { tx, org, spaceId, userId } = ctx;
  const criteria = (
    await tx.query<{
      id: string;
      title: string;
      criterion_key: string;
      required_work_ids: string[];
      evidence_requirement: string;
    }>(
      `SELECT id,criterion_key,title,evidence_requirement,required_work_ids FROM torchling_governance.a_w5_goal_criteria WHERE goal_id=$1 AND criteria_version=$2 ORDER BY id`,
      [id, g.criteria_version],
    )
  ).rows;
  const facts = await latest(ctx, id, g.criteria_version);
  const required = [...new Set(criteria.flatMap((c) => c.required_work_ids))].sort();
  if (forCommit) {
    const lockIds = new Set([
      ...required,
      ...facts.flatMap((e) => (e.sourceWorkId ? [e.sourceWorkId] : [])),
    ]);
    for (const workId of [...lockIds].sort()) await taskGate(ctx, workId);
  }
  const { rows: requiredTasks } = await tx.query<Wave5GoalComplete["requiredTasks"][number]>(
    `SELECT work_orders.id "workId",dv.id "currentDeliveryId",r.decision "reviewDecision",work_orders.criteria_version "criteriaVersion"
 FROM torchling_governance.work_orders JOIN torchling_governance.work_deliveries dv ON dv.work_id=work_orders.id AND dv.id=work_orders.current_delivery_id AND dv.criteria_version=work_orders.criteria_version
 JOIN torchling_governance.work_reviews r ON r.delivery_id=dv.id AND r.work_id=work_orders.id AND r.criteria_version=work_orders.criteria_version AND r.decision='approve'
 WHERE work_orders.org=$1 AND work_orders.space_id=$2 AND ${workReader.replace("reviewer_id=", "work_orders.reviewer_id=")} AND work_orders.id=ANY($4::uuid[]) AND work_orders.state='approved' ORDER BY work_orders.id`,
    [org, spaceId, userId, required],
  );
  const criteriaDecisions: Wave5GoalComplete["criteriaDecisions"] = [],
    items = [];
  for (const c of criteria) {
    const e = facts.find((y) => y.criterionId === c.id),
      visible = e && !e.withdrawn && (await trustedArtifact(ctx, e, verify));
    const state = !e
      ? "missing"
      : e.withdrawn
        ? "withdrawn"
        : !visible
          ? "restricted"
          : (e.decision ?? "pending");
    if (e && state === "passed")
      criteriaDecisions.push({
        criterionId: c.id,
        evidenceId: e.evidenceId,
        evidenceVersion: e.evidenceVersion,
        verificationId: e.verificationId,
        decisionVersion: e.decisionVersion,
      });
    items.push({
      criterionId: c.id,
      title: c.title,
      evidenceRequirement: c.evidence_requirement,
      required: true,
      state,
      evidenceRestricted: state === "restricted",
      ...(state === "restricted"
        ? {}
        : { criterionKey: c.criterion_key, requiredWorkIds: c.required_work_ids }),
      ...(visible
        ? {
            canWithdraw: g.status === "active" && e.actor === userId,
            artifactName: e.artifactRef,
            verificationId: e.verificationId,
            decisionVersion: e.decisionVersion,
            artifactRef: e.artifactRef,
            artifactVersion: e.sourceDeliveryId
              ? await content(ctx, "work_deliveries", e.sourceDeliveryId).open(
                  "version",
                  e.artifactVersion,
                )
              : e.artifactVersion,
            evidenceId: e.evidenceId,
            evidenceVersion: e.evidenceVersion,
          }
        : {}),
    });
  }
  const active = g.status === "active",
    isOwner = g.owner_id === userId,
    canSubmitEvidence = active && (isOwner || g.permissions.includes("goal_evidence_submit"));
  const artifacts = [];
  if (canSubmitEvidence && !forCommit) {
    const sources = await tx.query(
      `SELECT dv.id "sourceDeliveryId",dv.work_id "sourceWorkId",coalesce(dv.artifact_id,'delivery:'||dv.id::text) "artifactRef",dv.version "artifactVersion",dv.manifest_hash "contentDigest",ext.task_no name
 FROM torchling_governance.work_orders JOIN torchling_governance.work_deliveries dv ON dv.id=work_orders.current_delivery_id AND dv.work_id=work_orders.id AND dv.org=work_orders.org AND dv.space_id=work_orders.space_id
 JOIN torchling_governance.a_w5_work_extensions ext ON ext.work_id=work_orders.id
 WHERE work_orders.org=$1 AND work_orders.space_id=$2 AND ${workReader.replace("reviewer_id=", "work_orders.reviewer_id=")} AND work_orders.state='approved' AND work_orders.showcase_archived_at IS NULL ORDER BY dv.id LIMIT 100`,
      [org, spaceId, userId],
    );
    for (const row of sources.rows)
      artifacts.push({
        ...row,
        artifactVersion: await content(ctx, "work_deliveries", row.sourceDeliveryId).open(
          "version",
          row.artifactVersion,
        ),
      });
    const cross = await tx.query(
      `SELECT dd.id "sourceCwfDeliveryId",dp.artifact_version::text "artifactVersion",dp.artifact_hash "contentDigest",dp.delivered_payload_json->>'artifactRef' "artifactRef" FROM torchling_governance.a_cross_org_run_deliveries dd JOIN torchling_governance.a_cross_org_run_delivery_payloads dp ON dp.org=dd.org AND dp.delivery_id=dd.id WHERE dd.org=$1 AND dd.target_space_id=$2 AND dd.delivery_state='delivered' AND dd.approval_state IN ('approved','not_required') AND length(btrim(dp.delivered_payload_json->>'artifactRef'))>0 ORDER BY dd.id LIMIT 100`,
      [org, spaceId],
    );
    for (const row of cross.rows) artifacts.push({ ...row, name: row.artifactRef });
  }
  return {
    ok: true,
    goalId: id,
    spaceId,
    isOwner,
    actorKind: "human",
    permissions: g.permissions,
    goalRevision: g.revision,
    criteriaVersion: g.criteria_version,
    dateVersion: g.date_version,
    threadId: g.thread_id ?? undefined,
    canSubmitEvidence,
    canSupplement: active && isOwner && !!g.thread_id,
    canVerifyEvidence: active && g.permissions.includes("goal_evidence_verify"),
    canReschedule: active && (isOwner || g.permissions.includes("goal_schedule_write")),
    artifacts,
    requiredTasks,
    goalNo: g.goal_no,
    ready:
      g.status === "active" &&
      criteria.length > 0 &&
      criteria.length === criteriaDecisions.length &&
      requiredTasks.length === required.length,
    canComplete: active && g.permissions.includes("goal_complete"),
    items,
    requiredTasksReady: requiredTasks.length === required.length,
    manifest: {
      expectedGoalRevision: g.revision,
      expectedCriteriaVersion: g.criteria_version,
      requiredTasks,
      criteriaDecisions,
    },
  };
}
export function assertManifest(
  expected: Wave5GoalComplete,
  actual: Awaited<ReturnType<typeof readiness>>,
) {
  const { requestId: _, ...supplied } = expected;
  if (!actual.canComplete) throw new WaveError(403, "GOAL_COMPLETE_FORBIDDEN", "当前无完成权限。");
  if (
    !actual.ready ||
    !actual.manifest.criteriaDecisions.length ||
    !isDeepStrictEqual(supplied, actual.manifest)
  )
    stale("version_or_evidence_changed");
}
export async function completeGoal(
  ctx: Context,
  id: string,
  request: Wave5GoalComplete,
  verify?: VerifyArtifact,
): Promise<Wave5CompletionSnapshot> {
  const { tx, org, spaceId, userId } = ctx;
  await goalGate(ctx, id);
  await tx.query("SET LOCAL ROLE rakazo_w5_goal_complete");
  const {
    rows: [prior],
  } = await tx.query(
    `SELECT s.id,s.goal_revision,s.criteria_version,s.manifest_digest,e.goal_no FROM torchling_governance.a_w5_goal_completion_snapshots s JOIN torchling_governance.a_w5_goal_extensions e USING(goal_id)
 WHERE s.goal_id=$1 AND s.request_id=$2 AND s.completed_by=$3 AND s.verified_manifest_json=$4::jsonb AND EXISTS (SELECT FROM torchling_governance.a_w5_object_grants a WHERE a.object_id=$1 AND a.grantee_user_id=$3 AND a.permission='goal_complete' AND a.revoked_at IS NULL)`,
    [id, request.requestId, userId, JSON.stringify(request)],
  );
  if (prior) {
    await restoreWaveBase(tx);
    return {
      ok: true,
      goalId: id,
      goalNo: prior.goal_no,
      snapshotId: prior.id,
      previousGoalRevision: prior.goal_revision - 1,
      goalRevision: prior.goal_revision,
      criteriaVersion: prior.criteria_version,
      serverFullSetVerified: true,
      manifestDigest: prior.manifest_digest,
      completedBy: userId,
      remindersStopped: true,
      replayed: true,
    };
  }
  const {
    rows: [locked],
  } = await tx.query(
    "SELECT revision FROM torchling_governance.goals WHERE id=$1 AND org=$2 AND space_id=$3 AND status='active' FOR UPDATE",
    [id, org, spaceId],
  );
  check(locked, 403);
  const ext = await lockGoalExtension(ctx, id);
  await restoreWaveBase(tx);
  const current = await readiness(ctx, id, verify, true);
  assertManifest(request, current);
  const snapshotId = randomUUID(),
    rev = locked.revision + 1,
    digest = hash(request);
  await tx.query("SET LOCAL ROLE rakazo_w5_goal_complete");
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_goal_completion_snapshots(id,org,space_id,goal_id,goal_revision,criteria_version,verified_manifest_json,manifest_digest,completed_by,request_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      snapshotId,
      org,
      spaceId,
      id,
      rev,
      ext.criteria_version,
      JSON.stringify(request),
      digest,
      userId,
      request.requestId,
    ],
  );
  check(
    (
      await tx.query(
        "UPDATE torchling_governance.goals SET status='achieved',revision=$2,updated_at=now(),achieved_at=now() WHERE id=$1 AND revision=$3",
        [id, rev, locked.revision],
      )
    ).rowCount === 1,
  );
  check(
    (
      await tx.query(
        "UPDATE torchling_governance.a_w5_goal_extensions SET goal_status='achieved',updated_at=now() WHERE goal_id=$1",
        [id],
      )
    ).rowCount === 1,
  );
  await refreshReminders(ctx, [{ objectType: "goal", objectId: id }], "completed", true);
  return {
    ok: true,
    goalId: id,
    goalNo: ext.goal_no,
    snapshotId,
    previousGoalRevision: locked.revision,
    goalRevision: rev,
    criteriaVersion: ext.criteria_version,
    serverFullSetVerified: true,
    manifestDigest: digest,
    completedBy: userId,
    remindersStopped: true,
    replayed: false,
  };
}
