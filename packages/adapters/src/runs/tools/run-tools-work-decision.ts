import { createHash, randomUUID } from "node:crypto";
import { WorkRequestDecisionInputSchema } from "@rakazo/contracts";
import { companyWorkspaceOrg } from "@rakazo/db";
import type { ToolHandler } from "./run-tool-gate.js";

type Actor = {
  org: string;
  spaceId: string;
  userId: string;
  botId: string;
  threadId: string;
  messageId: string | null;
  runId: string;
  orderId?: string;
};
type Query = <T extends Record<string, unknown>>(sql: string, args: unknown[]) => Promise<T[]>;
type Order = { id: string; creator_id: string; task_no: string; message_id: string | null };
const hash = (values: unknown[]) =>
  createHash("sha256").update(JSON.stringify(values)).digest("hex");
const invalid = (error: string, issues?: { path: string; message: string }[]) => ({
  ok: false,
  status: 400,
  code: "INVALID_DECISION_SCHEMA",
  error,
  issues,
});
export function validateDecision(raw: unknown) {
  const parsed = WorkRequestDecisionInputSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return invalid(
    "结构化决策参数不符合要求：必须提供 2 到 4 个包含标题（<=80字）与一句话利弊后果（<=240字）的方案，并指定合法 recommendedIndex（0..len-1）。请补齐方案后重新调用 work_request_decision。",
    parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  );
}

// An explicit id can narrow the active thread binding, never replace it.
export async function boundOrders(query: Query, a: Actor, workItemId?: string, lock = false) {
  return query<Order>(
    `SELECT w.id,w.creator_id,e.task_no,
 coalesce((SELECT m.id FROM public.messages m WHERE m."threadId"=t.id AND m.id=$8), e.origin_message_id,w.message_id,$8) AS message_id
 FROM torchling_governance.work_orders w
 JOIN torchling_governance.a_w5_work_extensions e ON e.org=w.org AND e.space_id=w.space_id AND e.work_id=w.id
 JOIN public.threads t ON t.id=$5 AND t."spaceId"=w.space_id AND t."userId"=$3 AND t."botId"=$4
 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 JOIN public.bots b ON b.id=$4 AND b."spaceId"=w.space_id AND b."archivedAt" IS NULL AND NOT ('work_request_decision'=ANY(b."disabledBuiltinTools"))
 JOIN public.member m ON m."organizationId"=w.org AND m."userId"=$3 AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE w.org=$1 AND w.space_id=$2 AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL
 AND ($3=w.creator_id OR $3=w.reviewer_id)
 AND ($6::uuid IS NULL OR w.id=$6) AND (w.id=$7::uuid OR ($7 IS NULL AND (w.thread_id=t.id OR e.origin_thread_id=t.id OR e.manual_thread_link_id::text=t.id)))
 AND (w.lead_bot_id=$4 OR EXISTS (SELECT FROM torchling_governance.a_work_delegations d
 JOIN torchling_governance.a_work_delegation_attempts da ON da.delegation_id=d.id AND da.attempt_no=d.active_attempt_no
 WHERE d.org=w.org AND d.space_id=w.space_id AND d.work_id=w.id AND d.lead_bot_id=w.lead_bot_id AND d.member_bot_id=$4 AND d.state='running'
 AND da.state='running' AND da.child_run_id=$9 AND da.accepted_receipt_id IS NOT NULL))
 ORDER BY w.id LIMIT 2 ${lock ? "FOR UPDATE OF w" : ""}`,
    [
      a.org,
      a.spaceId,
      a.userId,
      a.botId,
      a.threadId,
      workItemId ?? null,
      a.orderId ?? null,
      a.messageId,
      a.runId,
    ],
  );
}

export async function requestWorkDecision(
  query: Query,
  a: Actor,
  executionId: string,
  raw: unknown,
) {
  const v = validateDecision(raw);
  if ("code" in v) return v;
  const orders = await boundOrders(query, a, v.workItemId, true);
  const order = orders[0];
  if (orders.length !== 1 || !order?.message_id)
    return invalid("需要绑定唯一有效的活动工作单和原对话。");
  const { org, spaceId, botId, userId } = a;
  const target = v.targetUserId ?? order.creator_id;
  const scope = [org, spaceId, order.id];
  const key = v.idempotencyKey ?? hash([a.runId, executionId]);
  const values = [
    v.workflowRunId ?? null,
    v.workflowNodeId ?? null,
    botId,
    target,
    v.question,
    v.context,
    v.options,
    v.recommendedIndex,
  ];
  const digest = hash([...scope, ...values]);
  const [prior] = await query<{
    decision_id: string;
    decision_digest: string;
    status: string;
    version: number;
  }>(
    `SELECT decision_id,decision_digest,status,version FROM torchling_governance.a_w5_work_decisions WHERE org_id=$1 AND space_id=$2 AND work_item_id=$3 AND idempotency_key=$4`,
    [...scope, key],
  );
  if (prior && prior.decision_digest !== digest)
    return {
      ok: false,
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
      error: "该请求编号已用于不同的决策。",
    };
  const id = prior?.decision_id ?? randomUUID();
  if (!prior) {
    const [member] = await query(
      `SELECT u.id FROM public.space_members sm JOIN public.member m USING ("organizationId","userId")
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE sm."organizationId"=$1 AND sm."spaceId"=$2 AND sm."userId"=$3 AND m.role IN ('owner','admin','member')`,
      [org, spaceId, target],
    );
    if (!member) return invalid("拍板人必须是当前空间的有效成员。");
    if (v.workflowRunId) {
      const [paused] = await query(
        `UPDATE torchling_governance.a_cross_org_workflow_runs r SET state='waiting_review',revision=revision+1,updated_at=clock_timestamp()
 FROM torchling_governance.a_cross_org_workflows w WHERE r.org=$1 AND r.id=$3 AND r.state='running' AND w.org=r.org AND w.id=r.workflow_id AND w.status='active'
 AND $2=ANY(w.involved_space_ids) AND ($4::text IS NULL OR $4=ANY(r.active_node_ids)) AND r.effective_auth_version=w.auth_version
 AND EXISTS(SELECT FROM jsonb_array_elements(r.graph_snapshot->'nodes') n WHERE n->>'nodeId'=ANY(r.active_node_ids) AND n->>'spaceId'=$2 AND ($4 IS NULL OR n->>'nodeId'=$4))
 RETURNING r.id`,
        [org, spaceId, v.workflowRunId, v.workflowNodeId ?? null],
      );
      if (!paused) return invalid("工作流未在当前空间运行或节点授权已失效。");
    }
    await query(
      `INSERT INTO torchling_governance.a_w5_work_decisions
 (org_id,space_id,work_item_id,workflow_run_id,workflow_node_id,requester_bot_id,target_user_id,question,context,options_jsonb,recommended_index,decision_id,source_thread_id,source_message_id,idempotency_key,decision_digest,status,version)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,'open',1) RETURNING decision_id`,
      [
        ...scope,
        ...values.slice(0, 6),
        JSON.stringify(v.options),
        v.recommendedIndex,
        id,
        a.threadId,
        order.message_id,
        key,
        digest,
      ],
    );
    if (userId === order.creator_id)
      await query(
        `UPDATE torchling_governance.a_w5_work_attempts SET exec_state='waiting_input',waiting_for_user_id=$4,waiting_question_id=$5,updated_at=clock_timestamp()
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND is_current AND exec_state IN ('queued','running','waiting_input') RETURNING id`,
        [...scope, target, id],
      );
    await query("SELECT pg_notify('a_live', $1)::text", [a.threadId]);
  }
  return {
    ok: true,
    replayed: !!prior,
    decisionId: id,
    version: prior?.version ?? 1,
    status: prior?.status ?? "open",
    workItemId: order.id,
    taskNo: order.task_no,
    targetUserId: target,
    nextInstruction:
      "已向负责人提交结构化决策并挂入任务中心「需要我」，请用 1–2 句话简要说明已提交决策等待拍板，勿在对话中重复粘贴冗长开放问题，停止当前推进直至收到决策回执。",
  };
}
export const workRequestDecision: ToolHandler = async ({ deps, run, runId, thread, bot }, call) => {
  const v = validateDecision(call.args);
  if ("code" in v) return v;
  const org = companyWorkspaceOrg();
  if (!org || run.trigger === "created" || thread.groupId || thread.externalConversationId)
    return invalid("仅限绑定活动工作单的原生对话。");
  const { spaceId, userId } = run;
  const result = await deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL ROLE rakazo_app`;
    await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.user_id',${userId},true),set_config('app.space_id',${spaceId},true),set_config('app.rls_bypass','off',true),set_config('app.exec_bot_id','',true)`;
    return requestWorkDecision(
      (sql, args) => tx.$queryRawUnsafe(sql, ...args),
      {
        org,
        userId,
        spaceId,
        botId: bot.id,
        runId,
        threadId: thread.id,
        messageId: run.sourceMessageId,
      },
      call.executionId,
      v,
    );
  });
  return call.finish(result);
};
