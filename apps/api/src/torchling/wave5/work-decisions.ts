import { createHash, randomUUID } from "node:crypto";
import type { Signer } from "@rakazo/adapters/external-ai-org";
import { allowedUrl, issueRollback, requestWorkDecision } from "@rakazo/adapters/external-ai-org";
import type {
  AnswerWorkDecisionInput,
  WorkDecisionQuery,
  WorkDecisionRecord,
} from "@rakazo/contracts";
import { WorkDecisionRecordSchema } from "@rakazo/contracts";
import type { externalDecisionRequest } from "@rakazo/contracts/external-ai-org";
import {
  decisionSource,
  requireGates,
  saveExternalAnswer,
  writebackProjection,
} from "@rakazo/db/external-ai-org";
import type { z } from "zod";
import { authorizeReadOnly, bindSpace } from "../../routes/torchling-work/access.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";
import { content } from "../../routes/torchling-work/storage.js";
import { decisionAuthority, visibleSpaces } from "./work-overview.js";

export class DecisionError extends Error {
  constructor(
    readonly status: 400 | 403 | 409,
    readonly code: string,
    readonly currentVersion?: number,
  ) {
    super(code);
  }
}
type Entry = {
  record: WorkDecisionRecord;
  authority: boolean;
  creator: string;
  lead: string;
  state: string;
  active: boolean;
  workflowActive: boolean;
  resumeIntended: boolean;
  workflowResumed: boolean;
  answerKey: string | null;
  digest: string | null;
  stamp: string;
};
async function decisions(ctx: Context, filters: Partial<WorkDecisionQuery>, id?: string) {
  const installed = (
    await ctx.tx.query<{ ready: boolean }>(
      "SELECT to_regclass('torchling_governance.a_decision_external_writebacks') IS NOT NULL AS ready",
    )
  ).rows[0]?.ready;
  const { rows } = await ctx.tx.query<Entry>(
    `SELECT ${decisionAuthority} AS authority,w.creator_id AS creator,w.lead_bot_id AS lead,w.state,
 w.state IN ('open','returned') AND w.showcase_archived_at IS NULL AS active,
 wd.resume_intended "resumeIntended",wd.workflow_resumed "workflowResumed",
 (wd.workflow_run_id IS NULL OR EXISTS (SELECT FROM torchling_governance.a_cross_org_workflow_runs r
    WHERE r.org=wd.org_id AND r.id=wd.workflow_run_id AND r.state='running')) AS "workflowActive",
 wd.answer_idempotency_key "answerKey",wd.answer_digest digest,
 to_char(wd.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') stamp,
 jsonb_build_object('decisionId',wd.decision_id,'orgId',wd.org_id,'spaceId',wd.space_id,'spaceName',$8::text,
 'externalWriteback',${installed ? writebackProjection : "NULL"},
 'workItemId',wd.work_item_id,'taskNo',coalesce(e.task_no,serial.display_code,''),'workTitle',w.title,
 'workflowRunId',wd.workflow_run_id,'workflowNodeId',wd.workflow_node_id,
 'source',jsonb_build_object('hostKind',wd.source_host_kind,'threadId',wd.source_thread_id,'messageId',wd.source_message_id,'botId',wd.requester_bot_id,'groupId',wd.source_group_id,'assignmentId',wd.source_assignment_id),
 'requesterBot',jsonb_build_object('id',wd.requester_bot_id,'name',coalesce(b.name,w.lead_bot_name),'color',b.color,'avatarSet',b."avatarSet"),
 'targetUser',jsonb_build_object('id',wd.target_user_id,'name',coalesce(u.name,'')),
 'question',wd.question,'context',wd.context,'options',wd.options_jsonb,'recommendedIndex',wd.recommended_index,
 'status',wd.status,'selectedOptionIndex',wd.selected_option_index,'customReply',wd.custom_reply,'answeredBy',wd.answered_by,
 'answeredAt',wd.answered_at,'version',wd.version,'canAnswer',wd.status='open' AND ${decisionAuthority},
 'createdAt',wd.created_at,'updatedAt',wd.updated_at,'receiptMessageId',receipt.ref_id,'continuationRunId',resume.ref_id) AS record
 FROM torchling_governance.a_w5_work_decisions wd
 ${installed ? "LEFT JOIN torchling_governance.a_decision_external_writebacks wb ON wb.org_id=wd.org_id AND wb.space_id=wd.space_id AND wb.decision_id=wd.decision_id" : ""}
 JOIN torchling_governance.work_orders w ON w.org=wd.org_id AND w.space_id=wd.space_id AND w.id=wd.work_item_id
 LEFT JOIN torchling_governance.a_w5_serial_registry serial ON serial.org=w.org AND serial.space_id=w.space_id
 AND serial.object_id=w.id AND serial.object_type='task' AND serial.status='active'
 LEFT JOIN torchling_governance.a_w5_work_extensions e ON e.org=w.org AND e.space_id=w.space_id AND e.work_id=w.id
 LEFT JOIN public.bots b ON b.id=wd.requester_bot_id AND b."spaceId"=wd.space_id
 LEFT JOIN public."user" u ON u.id=wd.target_user_id
 LEFT JOIN torchling_governance.a_w5_work_decision_deliveries receipt ON receipt.decision_id=wd.decision_id AND receipt.kind='thread_receipt'
 LEFT JOIN torchling_governance.a_w5_work_decision_deliveries resume ON resume.decision_id=wd.decision_id AND resume.kind='continuation_run'
 WHERE wd.org_id=$1 AND wd.space_id=$2 AND ($4::uuid IS NULL OR wd.decision_id=$4)
 AND ($5::uuid IS NULL OR wd.work_item_id=$5) AND ($6::text IS NULL OR wd.source_thread_id=$6)
 AND ($7::text[] IS NULL OR wd.source_message_id=ANY($7))
 AND (NOT $9::boolean OR (wd.status='open' AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL)) AND (NOT $10::boolean OR ${decisionAuthority})`,
    [
      ctx.org,
      ctx.spaceId,
      ctx.userId,
      id ?? null,
      filters.workItemId ?? null,
      filters.threadId ?? null,
      filters.messageId ?? null,
      ctx.space.name,
      filters.status === "open",
      filters.mine === "true",
    ],
  );
  for (const row of rows) {
    const d = WorkDecisionRecordSchema.parse(row.record);
    d.workTitle = await content(ctx, "work_orders", d.workItemId).open("title", d.workTitle);
    row.record = d;
  }
  return rows;
}

export async function getWorkDecision(ctx: Context, id: string) {
  const [row] = await decisions(ctx, {}, id);
  check(row, 403);
  return { ok: true, decision: row.record };
}

export async function createExternalDecision(
  ctx: Context,
  input: z.infer<typeof externalDecisionRequest>,
) {
  const { dispatchId, attestationId, scriptSha256, decisionKind, workItemId, threadId } = input;
  const src = await decisionSource(ctx, dispatchId);
  check(src.kind === decisionKind, 400);
  const grid = decisionKind === "microgrid_control";
  if (grid) await requireGates(ctx, dispatchId, attestationId, scriptSha256);
  else check(!attestationId && !scriptSha256, 400);
  if (!src.callbackBase) throw new DecisionError(400, "INVALID_CALLBACK");
  const url = allowedUrl(src.callbackBase, src.hosts);
  if (url.search) throw new DecisionError(400, "INVALID_CALLBACK");
  // The public reviewer owns a separate resource space. Only the active
  // order's local lead can request a decision in the user's native thread.
  const {
    rows: [order],
  } = await ctx.tx.query<{ lead_bot_id: string }>(
    `SELECT w.lead_bot_id FROM torchling_governance.work_orders w
 JOIN public.bots b ON b.id=w.lead_bot_id AND b."spaceId"=w.space_id AND b."archivedAt" IS NULL
 JOIN torchling_governance.visible_workspaces($1,$4) v ON v.id=w.space_id AND v.kind IN ('private','project')
 WHERE w.org=$1 AND w.space_id=$2 AND w.id=$3 AND w.state IN ('open','returned')
 AND w.showcase_archived_at IS NULL AND ($4=w.creator_id OR $4=w.reviewer_id) FOR UPDATE OF w`,
    [ctx.org, ctx.spaceId, workItemId, ctx.userId],
  );
  check(order?.lead_bot_id && order.lead_bot_id !== src.botId, 403);
  const requesterBotId = order.lead_bot_id;
  const result = await requestWorkDecision(
    async (sql, args) => (await ctx.tx.query(sql, args)).rows,
    {
      org: ctx.org,
      spaceId: ctx.spaceId,
      userId: ctx.userId,
      threadId,
      botId: requesterBotId,
      runId: dispatchId,
      messageId: null,
    },
    dispatchId,
    {
      workItemId,
      idempotencyKey: "external:" + dispatchId,
      question: grid ? "是否批准下发微网调控策略？" : "是否批准本次初审结果回写？",
      context: src.summary.slice(0, 1200),
      recommendedIndex: 1,
      options: [
        {
          label: "批准",
          summary: grid ? "按已验证版本签名下发策略" : "按审核时的资源版本回写审批结果",
        },
        { label: "驳回", summary: "停止本次回写，保留原资源" },
      ],
    },
  );
  if ("code" in result)
    throw new DecisionError(
      result.status === 409 ? 409 : 400,
      result.code ?? "INVALID_DECISION_SCHEMA",
    );
  const id = result.decisionId;
  if (result.replayed) {
    const match = await ctx.tx.query(
      `SELECT 1 FROM torchling_governance.a_decision_external_writebacks WHERE decision_id=$1 AND dispatch_id=$2 AND attestation_id IS NOT DISTINCT FROM $3::uuid AND gate_snapshot->>'scriptSha256' IS NOT DISTINCT FROM $4::text
       AND source_thread_id=$5 AND requester_bot_id=$6 AND reviewer_bot_id=$7`,
      [
        id,
        dispatchId,
        attestationId ?? null,
        scriptSha256 ?? null,
        threadId,
        requesterBotId,
        src.botId,
      ],
    );
    if (!match.rowCount) throw new DecisionError(409, "IDEMPOTENCY_KEY_REUSED");
  } else {
    await ctx.tx.query(
      `INSERT INTO torchling_governance.a_decision_external_writebacks
 (org_id,space_id,decision_id,dispatch_id,attestation_id,decision_kind,source_thread_id,requester_bot_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        ctx.org,
        ctx.spaceId,
        id,
        dispatchId,
        attestationId ?? null,
        decisionKind,
        threadId,
        requesterBotId,
      ],
    );
  }
  return { ...(await getWorkDecision(ctx, id)), replayed: result.replayed };
}

type Approval = { confirm: () => Promise<void>; signer: () => Signer };
export async function authorizeExternalAnswer(
  ctx: Context,
  d: WorkDecisionRecord,
  input: AnswerWorkDecisionInput,
  auth?: Approval,
) {
  const wb = d.externalWriteback;
  if (!wb) return;
  check(d.targetUser.id === ctx.userId, 403);
  if (input.selectedOptionIndex !== 0 && input.selectedOptionIndex !== 1)
    throw new DecisionError(400, "INVALID_DECISION_SCHEMA");
  if (wb.requiresConfirmIdentity) {
    if (!auth) throw new DecisionError(403, "IDENTITY_CONFIRMATION_REQUIRED");
    await auth.confirm();
  }
  if (
    input.selectedOptionIndex === 0 &&
    wb.requiresDisclaimerAck &&
    input.disclaimerAcknowledged !== true
  )
    throw new DecisionError(400, "DISCLAIMER_ACK_REQUIRED");
  if (input.selectedOptionIndex === 0 && wb.decisionKind === "microgrid_control") {
    if (
      !wb.requiresConfirmIdentity ||
      !auth ||
      !wb.gate?.staticCheck.pass ||
      !wb.gate.simulation.pass ||
      Date.parse(wb.gate.expiresAt) <= Date.now()
    )
      throw new DecisionError(400, "MICROGRID_GATE_INCOMPLETE");
    auth.signer(); // Require an available delivery signer before queueing a deployment.
    return issueRollback(d.decisionId);
  }
}

export async function listWorkDecisions(ctx: Context, q: WorkDecisionQuery) {
  const all = new Map<string, Entry>();
  for (const s of await visibleSpaces(ctx)) {
    if (q.spaceId && !q.spaceId.includes(s.id)) continue;
    const space = await authorizeReadOnly(
      ctx.tx,
      { org: ctx.org, userId: ctx.userId, spaceId: s.id },
      ctx.ring,
    );
    for (const entry of await decisions(space, q)) all.set(entry.record.decisionId, entry);
  }
  await bindSpace(ctx.tx, ctx);
  const entries = [...all.values()].sort(
    (a, b) =>
      b.stamp.localeCompare(a.stamp) || b.record.decisionId.localeCompare(a.record.decisionId),
  );
  const cursor = (x: Entry) =>
    Buffer.from(x.stamp + "/" + x.record.decisionId).toString("base64url");
  const start = q.cursor ? entries.findIndex((x) => cursor(x) === q.cursor) + 1 : 0;
  if (q.cursor && !start) throw new DecisionError(409, "VERSION_CONFLICT");
  const page = entries.slice(start, start + q.limit);
  const open = entries.filter((x) => x.record.status === "open");
  return {
    ok: true,
    counts: {
      open: open.length,
      mineOpen: open.filter((x) => x.authority).length,
      answered: entries.filter((x) => x.record.status === "answered").length,
      total: entries.length,
    },
    items: page.map((x) => x.record),
    nextCursor: start + page.length < entries.length ? cursor(page[page.length - 1]!) : null,
  };
}

async function resumeWorkflow(ctx: Context, id: string, decisionId: string) {
  const result = await ctx.tx.query(
    `UPDATE torchling_governance.a_cross_org_workflow_runs r
 SET state='running',revision=revision+1,updated_at=clock_timestamp()
 FROM torchling_governance.a_cross_org_workflows w
 WHERE r.org=$1 AND r.id=$2 AND r.state='waiting_review' AND w.org=r.org AND w.id=r.workflow_id AND w.status='active'
 AND r.effective_auth_version=w.auth_version AND r.effective_graph_digest=w.graph_digest AND $3=ANY(w.involved_space_ids)
 AND (w.peer_expires_at IS NULL OR w.peer_expires_at>clock_timestamp())
 AND NOT EXISTS(SELECT FROM torchling_governance.a_w5_work_decisions wd WHERE wd.org_id=$1 AND wd.workflow_run_id=r.id AND wd.status='open' AND wd.decision_id<>$4)
 AND NOT EXISTS(SELECT FROM unnest(w.involved_space_ids) sid WHERE NOT EXISTS(
 SELECT FROM torchling_governance.a_cross_org_space_consents c JOIN public."user" u ON u.id=c.signer_user_id AND u."deactivatedAt" IS NULL
 JOIN public.member m ON m."userId"=u.id AND m."organizationId"=c.org AND m.role IN ('owner','admin','member')
 JOIN public.spaces s ON s.id=c.space_id AND s."organizationId"=c.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 LEFT JOIN torchling_governance.ai_organizations ao ON ao.org=c.org AND ao.space_id=c.space_id
 LEFT JOIN public.space_members sm ON sm."organizationId"=c.org AND sm."spaceId"=c.space_id AND sm."userId"=u.id
 WHERE c.org=w.org AND c.workflow_id=w.id AND c.space_id=sid AND c.auth_version=w.auth_version AND c.graph_digest=w.graph_digest
 AND c.involved_space_ids=w.involved_space_ids AND c.canonical_graph_json=w.canonical_graph_json AND c.decision='approved'
 AND CASE WHEN c.signer_authority='enterprise_admin' THEN m.role IN ('owner','admin') WHEN c.signer_authority='legacy_import' THEN true
 WHEN ao.id IS NOT NULL THEN ao.owner_id=c.signer_user_id ELSE sm.role='owner' END)) RETURNING r.id`,
    [ctx.org, id, ctx.spaceId, decisionId],
  );
  return result.rowCount === 1;
}

// Lock the parent first, so two answers to different questions cannot both
// observe a remaining blocker. Terminal rows are SELECT-only under the policy.
export async function answerWorkDecision(
  ctx: Context,
  id: string,
  key: string,
  input: AnswerWorkDecisionInput,
  auth?: Approval,
) {
  const args = [ctx.org, ctx.spaceId, id];
  const parent = await ctx.tx.query(
    `SELECT w.id FROM torchling_governance.work_orders w JOIN torchling_governance.a_w5_work_decisions wd
 ON w.id=wd.work_item_id AND w.org=wd.org_id AND w.space_id=wd.space_id
 WHERE wd.org_id=$1 AND wd.space_id=$2 AND wd.decision_id=$3 FOR UPDATE OF w`,
    args,
  );
  check(parent.rowCount, 403);
  const [before] = await decisions(ctx, {}, id);
  check(before?.authority, 403);
  const d = before.record;
  let proof: ReturnType<typeof issueRollback> | undefined;
  const index = input.selectedOptionIndex ?? null,
    reply = input.customReply ?? null;
  const digest = createHash("sha256")
    .update(
      JSON.stringify(
        d.externalWriteback
          ? [id, index, reply, input.disclaimerAcknowledged === true]
          : [id, index, reply],
      ),
    )
    .digest("hex");
  let { workflowResumed, resumeIntended } = before;
  const replayed =
    d.status === "answered" && before.answerKey === key && d.answeredBy === ctx.userId;
  if (replayed) {
    if (d.externalWriteback?.requiresConfirmIdentity) {
      if (!auth) throw new DecisionError(403, "IDENTITY_CONFIRMATION_REQUIRED");
      await auth.confirm();
    }
    if (before.digest !== digest) throw new DecisionError(409, "IDEMPOTENCY_KEY_REUSED");
  } else {
    if (!before.active || d.status !== "open") throw new DecisionError(409, "DECISION_NOT_OPEN");
    const locked = await ctx.tx.query<{ version: number }>(
      `SELECT version FROM torchling_governance.a_w5_work_decisions
 WHERE org_id=$1 AND space_id=$2 AND decision_id=$3 AND status='open' FOR UPDATE`,
      args,
    );
    check(locked.rows[0], 403);
    if (locked.rows[0].version !== input.expectedVersion)
      throw new DecisionError(409, "VERSION_CONFLICT", locked.rows[0].version);
    if (index !== null && index >= d.options.length)
      throw new DecisionError(400, "INVALID_DECISION_SCHEMA");
    proof = await authorizeExternalAnswer(ctx, d, input, auth);
  }
  const scope = [ctx.org, ctx.spaceId, d.workItemId];
  const {
    rows: [n],
  } = await ctx.tx.query<{ remaining: number }>(
    `SELECT count(*)::int remaining FROM torchling_governance.a_w5_work_decisions
      WHERE org_id=$1 AND space_id=$2 AND work_item_id=$3 AND decision_id<>$4 AND status='open'`,
    [...scope, id],
  );
  const remaining = n?.remaining ?? 0;
  if (!replayed) {
    workflowResumed =
      remaining === 0 && !!d.workflowRunId && (await resumeWorkflow(ctx, d.workflowRunId, id));
    resumeIntended = remaining === 0 && (!d.workflowRunId || workflowResumed);
    const saved = await ctx.tx.query(
      `UPDATE torchling_governance.a_w5_work_decisions SET status='answered',selected_option_index=$4,custom_reply=$5,answered_by=$6,answered_at=clock_timestamp(),
 answer_idempotency_key=$7,answer_digest=$8,version=version+1,updated_at=clock_timestamp(),resume_intended=$10,workflow_resumed=$11
 WHERE org_id=$1 AND space_id=$2 AND decision_id=$3 AND status='open' AND version=$9`,
      [
        ...args,
        index,
        reply,
        ctx.userId,
        key,
        digest,
        input.expectedVersion,
        resumeIntended,
        workflowResumed,
      ],
    );
    check(saved.rowCount === 1, 403);
    if (d.externalWriteback)
      await saveExternalAnswer(
        ctx,
        id,
        index === 0,
        index === 0 &&
          d.externalWriteback.requiresDisclaimerAck &&
          input.disclaimerAcknowledged === true,
        proof,
      );
    if (!remaining && ctx.userId === before.creator)
      await ctx.tx.query(
        `UPDATE torchling_governance.a_w5_work_attempts SET exec_state='running',waiting_for_user_id=NULL,waiting_question_id=NULL,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND is_current AND exec_state='waiting_input'
 AND EXISTS(SELECT FROM torchling_governance.a_w5_work_decisions x WHERE x.org_id=$1 AND x.space_id=$2 AND x.work_item_id=$3 AND x.decision_id::text=waiting_question_id)`,
        scope,
      );
    await ctx.tx.query("SELECT pg_notify('a_live', $1)", [d.source.threadId]);
    const queue = await ctx.tx.query<{ installed: boolean }>(
      "SELECT to_regnamespace('graphile_worker') IS NOT NULL AS installed",
    );
    if (!queue.rows[0]) throw new Error("Graphile schema check returned no result");
    if (queue.rows[0].installed) {
      await ctx.tx.query(
        `SELECT graphile_worker.add_job('work_decision.deliver',
        json_build_object('decisionId',$1::text,'orgId',$2::text,'spaceId',$3::text,'actorUserId',$4::text),
        run_at => clock_timestamp() + interval '15 seconds',max_attempts => 12,
        job_key => 'work-decision-deliver:' || $1::text,job_key_mode => 'preserve_run_at')`,
        [id, ctx.org, ctx.spaceId, ctx.userId],
      );
    }
  }
  const [after] = await decisions(ctx, {}, id);
  check(after, 403);
  return { replayed, workflowResumed, resumeIntended, remaining, after };
}

export type DecisionDelivery = (entry: {
  decision: WorkDecisionRecord;
  creator: string;
  lead: string;
  resume: boolean;
}) => Promise<{ receiptMessageId: string; runId: string | null }>;
type Answer = Awaited<ReturnType<typeof answerWorkDecision>>;
export async function sendDecision(result: Answer, send: DecisionDelivery) {
  const { after, resumeIntended } = result;
  const d = after.record;
  const resume =
    resumeIntended &&
    after.active &&
    after.workflowActive &&
    !result.remaining &&
    !d.continuationRunId;
  if (d.receiptMessageId && !resume) return null;
  return send({ decision: d, creator: after.creator, lead: after.lead, resume });
}

export async function recordDecisionDeliveries(
  ctx: Context,
  result: Answer,
  refs: Awaited<ReturnType<DecisionDelivery>> | null,
) {
  const { remaining, replayed, workflowResumed, after } = result;
  const d = after.record;
  check(d.answeredBy === ctx.userId && d.spaceId === ctx.spaceId && d.orgId === ctx.org, 403);
  const receiptMessageId = d.receiptMessageId ?? refs?.receiptMessageId;
  const runId = d.continuationRunId ?? refs?.runId ?? null;
  if (refs) {
    for (const [kind, ref] of [
      ["thread_receipt", receiptMessageId],
      ["continuation_run", runId],
    ] as const) {
      if (ref)
        await ctx.tx.query(
          `INSERT INTO torchling_governance.a_w5_work_decision_deliveries
 (delivery_id,org_id,space_id,decision_id,kind,ref_id,actor_user_id)
 VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(decision_id,kind) DO NOTHING`,
          [randomUUID(), ctx.org, ctx.spaceId, d.decisionId, kind, ref, ctx.userId],
        );
    }
  }
  return {
    ok: true,
    replayed,
    decision: { ...d, receiptMessageId, continuationRunId: runId },
    work: {
      workId: d.workItemId,
      taskNo: d.taskNo,
      businessState: after.state,
      executionState: remaining ? "needs_human" : runId ? "running" : "not_dispatched",
      remainingOpenDecisions: remaining,
    },
    continuation: {
      status: runId ? "enqueued" : "pending",
      ...(!runId && {
        reason: !after.active
          ? "work_not_active"
          : remaining || (!d.workflowRunId && !result.resumeIntended)
            ? "remaining_open_decisions"
            : "workflow_not_resumed",
      }),
      runId,
      receiptMessageId,
      workflowResumed,
    },
  };
}
