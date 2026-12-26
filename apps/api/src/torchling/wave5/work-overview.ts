import type { Wave5WorkItem, Wave5WorkOverview } from "@rakazo/contracts";
import { supportsGoalsAndMeetings } from "@rakazo/contracts";
import { z } from "zod";
import { authorizeReadOnly, bindSpace, workReader } from "../../routes/torchling-work/access.js";
import type { Context, State } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";
import type { QuickItem } from "../../routes/torchling-work/quick-work.js";
import { quickRows } from "../../routes/torchling-work/quick-work.js";
import { content } from "../../routes/torchling-work/storage.js";

const key = z.string().trim().min(1).max(160);
const keys = z.array(key).min(1).max(40).optional();
export const overviewQuery = z.strictObject({
  spaceId: keys,
  workId: keys,
  messageId: keys,
  threadId: key.optional(),
  assignmentId: key.optional(),
  spaceIds: z.string().min(1).max(4096).optional(),
  lockedSpaceId: z.string().min(1).optional(),
  externalSource: z.enum(["github", "notion", "slack", "linear"]).optional(),
  q: z.string().trim().max(160).optional(),
  state: z.enum(["open", "returned", "approved", "pending_review"]).optional(),
  mine: z.enum(["true", "false"]).optional(),
  botId: key.optional(),
  includeParked: z.boolean().optional(),
  cursor: z.string().max(300).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
// Use the same actor and space bindings as w5_decision_update, including
// the AI organization exception to ordinary space ownership.
export const decisionAuthority = `(CASE WHEN wd.target_user_id IS NOT NULL THEN wd.target_user_id=$3
 ELSE EXISTS(
 SELECT FROM torchling_governance.ai_organizations ao WHERE ao.org=wd.org_id AND ao.space_id=wd.space_id AND ao.owner_id=$3)
 OR (EXISTS (SELECT FROM public.space_members sm WHERE sm."organizationId"=wd.org_id AND sm."spaceId"=wd.space_id AND sm."userId"=$3 AND sm.role='owner')
 AND NOT EXISTS (SELECT FROM torchling_governance.ai_organizations ao WHERE ao.space_id=wd.space_id)) END)`;
type Summary = Omit<
  Wave5WorkItem,
  "leadBot" | "spaceName" | "stepProgress" | "allowedActions" | "mine" | "parentRef" | "goalRef"
> & {
  myOpenDecisions: number;
  updated: string;
  host: "workbench" | "service_message" | "managed_group" | "native_group" | null;
  thread: string;
  message: string;
  group_id: string | null;
  assignment: string | null;
  bot: string;
  bot_name: string;
  creator: string;
  reviewer: string;
  rights: string[];
  done: number;
  total: number | null;
  parent_id: string | null;
  parent_no: string | null;
  goal_id: string | null;
  goal_no: string | null;
};
type DirectoryContext = Pick<Context, "tx" | "org" | "userId">;
export async function visibleSpaces(ctx: DirectoryContext) {
  return (
    await ctx.tx.query<{ id: string; name: string; kind: string }>(
      `SELECT v.id,v.kind,s.name FROM torchling_governance.visible_workspaces($1,$2) v JOIN public.spaces s ON s.id=v.id AND s."organizationId"=$1 ORDER BY v.id`,
      [ctx.org, ctx.userId],
    )
  ).rows;
}
// Check explicit IDs against the full directory before narrowing it. An unknown
// space must never turn a scoped read into an unrestricted one.
export async function goalAndMeetingSpaces(
  ctx: DirectoryContext & { spaceId: string },
  requested?: string[],
  personal = false,
) {
  const directory = (await visibleSpaces(ctx)).filter(
    (space) => !personal || space.kind === "private",
  );
  check(!requested || requested.every((id) => directory.some((space) => space.id === id)), 403);
  const available = directory.filter(supportsGoalsAndMeetings);
  // Project lifecycle RLS requires binding each space before checking its archive flag.
  const projects = available.filter((s) => s.kind === "project");
  const archived = new Set<string>();
  const sql = "SELECT 1 WHERE torchling_governance.project_read_only($1,$2)";
  try {
    for (const { id } of projects) {
      await bindSpace(ctx.tx, { ...ctx, spaceId: id });
      if ((await ctx.tx.query(sql, [ctx.org, id])).rowCount) archived.add(id);
    }
  } finally {
    if (projects.length) await bindSpace(ctx.tx, ctx);
  }
  return available.filter((s) => !archived.has(s.id));
}

export function allowedActions(
  state: State,
  owner: boolean,
  reviewer: boolean,
  rights: string[],
  permissions?: {
    canSubmit: boolean;
    canReview: boolean;
    canSetReviewer: boolean;
    canDispatch: boolean;
    canUnseal?: boolean;
    canClaim?: boolean;
  },
) {
  return [
    "view",
    ...(owner && permissions?.canUnseal ? ["unseal"] : []),
    ...(owner && permissions?.canClaim ? ["claim"] : []),
    ...(owner || rights.includes("work_supplement") ? ["supplement"] : []),
    ...(state !== "approved" && (owner || rights.includes("work_schedule_write"))
      ? ["reschedule"]
      : []),
    ...((permissions?.canDispatch ?? (owner && state === "open")) ? ["dispatch"] : []),
    ...((permissions?.canSubmit ?? (owner && (state === "open" || state === "returned")))
      ? ["submit"]
      : []),
    ...((permissions?.canSetReviewer ?? (owner && state !== "approved")) ? ["setReviewer"] : []),
    ...((permissions?.canReview ?? (reviewer && state === "pending_review"))
      ? ["approve", "return"]
      : []),
    ...(rights.includes("work_trace_read") ? ["trace"] : []),
  ];
}
async function scan(ctx: Context, id: string | null, botId?: string) {
  const { rows } = await ctx.tx.query<Summary>(
    `WITH visible AS (
 SELECT * FROM torchling_governance.work_orders WHERE org=$1 AND space_id=$2 AND (${workReader} OR EXISTS(
 SELECT FROM torchling_governance.a_w5_work_decisions wd WHERE wd.org_id=$1 AND wd.space_id=$2 AND wd.work_item_id=work_orders.id AND wd.status='open' AND ${decisionAuthority}
 )) AND showcase_archived_at IS NULL)
 SELECT card.host_kind host,card.thread_id thread,card.message_id message,card.group_id,card.assignment,w.id "workId",coalesce(e.task_no,serial.display_code,'') "taskNo",w.space_id "spaceId",w.title,w.creator_id creator,w.reviewer_id reviewer,
 w.lead_bot_id bot,w.lead_bot_name bot_name,w.state "businessState",w.updated_at::text updated,
 d.n "openDecisionCount",d.mine "myOpenDecisions",d.pending "pendingDecision",coalesce(e.step_done,0) done,e.step_total total,e.blocked_reason "blockedReason",e.next_action "nextAction",
 coalesce(e.origin_kind,'manual') "sourceKind",e.origin_external_source "externalSource",coalesce(e.collab_mechanism,'single') "collabMechanism",
 parent.work_id parent_id,parent.task_no parent_no,g.object_id goal_id,g.display_code goal_no,
 ARRAY(SELECT permission FROM torchling_governance.a_w5_object_grants a WHERE a.org=$1 AND a.space_id=$2
 AND a.object_type='task' AND a.object_id=w.id AND a.grantee_user_id=$3 AND a.revoked_at IS NULL) rights,
 CASE WHEN w.state IN ('approved','pending_review') THEN 'submitted'
 WHEN last.kind='dispatch-failed' THEN 'failed' WHEN last.kind='dispatch-completed' THEN 'completed'
 WHEN last.kind='dispatch-started' AND last.occurred_at>now()-interval '90 seconds' THEN 'running'
 WHEN last.kind IS NOT NULL THEN 'unverified' ELSE 'not_dispatched' END "executionState",
 last.attempt "currentAttemptNo"
 FROM visible w LEFT JOIN torchling_governance.a_w5_serial_registry serial ON serial.org=w.org AND serial.space_id=w.space_id
 AND serial.object_id=w.id AND serial.object_type='task' AND serial.status='active'
 LEFT JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=w.id AND e.org=$1 AND e.space_id=$2
 LEFT JOIN LATERAL (
 SELECT count(*)::int n,count(*) FILTER(WHERE ${decisionAuthority})::int mine,
 (jsonb_agg(jsonb_build_object('decisionId',wd.decision_id,'question',wd.question,'targetUserId',wd.target_user_id,
 'recommendedIndex',wd.recommended_index,'optionCount',jsonb_array_length(wd.options_jsonb),'createdAt',wd.created_at,'version',wd.version)
 ORDER BY wd.created_at DESC,wd.decision_id DESC)->0) pending
 FROM torchling_governance.a_w5_work_decisions wd WHERE wd.org_id=$1 AND wd.space_id=$2 AND wd.work_item_id=w.id AND wd.status='open'
 ) d ON true
 LEFT JOIN LATERAL (
 SELECT c.host_kind,c.thread_id,c.message_id,coalesce(gc.group_id,ng.id) group_id,sup.assignment
 FROM torchling_governance.a_w5_work_dynamic_cards c
 LEFT JOIN torchling_governance.group_conversations gc ON c.host_kind='managed_group' AND gc.org=c.org AND gc.space_id=c.space_id AND gc.thread_id=c.thread_id
 LEFT JOIN public.threads nt ON nt.id=c.thread_id AND nt."spaceId"=c.space_id AND nt."userId"=$3
 LEFT JOIN public.chat_groups ng ON c.host_kind='native_group' AND ng.id=nt."groupId" AND ng."userId"=$3 AND ng."archivedAt" IS NULL
 LEFT JOIN LATERAL(SELECT t.assignment FROM torchling_governance.workbench_targets($1,$6) t
 WHERE $6::text IS NOT NULL AND t.mode='supervision' AND t.bot=w.lead_bot_id AND t.assignment=c.thread_id AND t.space=c.space_id
 AND EXISTS(SELECT FROM jsonb_array_elements(torchling_governance.workbench_conversation($1,$6,t.assignment,'history',NULL,NULL,NULL,NULL)->'turns') m WHERE m->>'id'=c.message_id AND m->>'state'='done')) sup ON c.host_kind IN ('service_message','workbench')
 WHERE c.work_id=w.id AND c.org=w.org AND c.space_id=w.space_id AND c.thread_id=e.origin_thread_id AND c.message_id=e.origin_message_id
 AND ((c.host_kind='managed_group' AND EXISTS(SELECT FROM torchling_governance.group_readable_messages gm WHERE gm.org=c.org AND gm.space_id=c.space_id AND gm.group_id=gc.group_id AND gm.message_id=c.message_id))
 OR (c.host_kind='native_group' AND ng.id IS NOT NULL AND EXISTS(SELECT FROM public.messages m WHERE m."threadId"=nt.id AND m.id=c.message_id))
 OR (c.host_kind IN ('workbench','service_message') AND (sup.assignment IS NOT NULL OR
 (nt."botId"=w.lead_bot_id AND nt."groupId" IS NULL AND EXISTS(SELECT FROM public.messages m WHERE m."threadId"=nt.id AND m.id=c.message_id AND NOT torchling_governance.workbench_hidden('thread',nt.id,m.id)))
 OR EXISTS(SELECT FROM torchling_governance.bot_dm d JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id WHERE d.org=c.org AND d.member_id=$3 AND d.bot=w.lead_bot_id AND d.id::text=c.thread_id AND t.seq::text=c.message_id AND t.state='done' AND NOT torchling_governance.workbench_hidden('service',c.thread_id,c.message_id)))))
 ORDER BY c.updated_at DESC,c.id LIMIT 1) card ON true
 LEFT JOIN torchling_governance.a_w5_work_extensions parent ON parent.work_id=e.parent_work_id AND parent.org=e.org AND parent.space_id=e.space_id AND EXISTS(SELECT FROM visible p WHERE p.id=parent.work_id)
 LEFT JOIN torchling_governance.a_w5_serial_registry g ON g.org=$1 AND g.space_id=$2 AND g.object_type='goal' AND g.status='active' AND g.object_id=e.goal_id
 LEFT JOIN LATERAL (SELECT kind,occurred_at,(count(*) FILTER(WHERE kind='dispatch-started') OVER())::int attempt
 FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=w.id::text AND actor=w.creator_id AND kind IN ('dispatch-started','dispatch-completed','dispatch-failed') ORDER BY seq DESC LIMIT 1) last ON true
 WHERE (e.work_id IS NOT NULL OR d.n>0) AND ($4::uuid IS NULL OR w.id=$4) AND ($5::text IS NULL OR w.lead_bot_id=$5 OR EXISTS(SELECT FROM torchling_governance.a_work_delegations d WHERE d.work_id=w.id AND d.org=w.org AND d.space_id=w.space_id AND d.member_bot_id=$5))`,
    [
      ctx.org,
      ctx.spaceId,
      ctx.userId,
      id,
      botId ?? null,
      "sessionId" in ctx ? ctx.sessionId : null,
    ],
  );
  return rows;
}
async function project(
  ctx: Context,
  r: Summary,
  permissions?: Parameters<typeof allowedActions>[4],
): Promise<Wave5WorkItem> {
  const owner = r.creator === ctx.userId,
    reviewer = r.reviewer === ctx.userId;
  const waiting =
    r.businessState !== "approved" &&
    r.businessState !== "pending_review" &&
    r.openDecisionCount > 0
      ? r.pendingDecision
      : null;
  return {
    dynamicCard: r.host
      ? {
          kind: "work_card",
          workId: r.workId,
          spaceId: r.spaceId,
          botId: r.bot,
          hostKind: r.assignment ? "supervision" : r.host,
          threadId: r.thread,
          messageId: r.message,
          ...(r.assignment ? { assignmentId: r.assignment } : {}),
          ...(r.group_id ? { groupId: r.group_id } : {}),
        }
      : null,
    workId: r.workId,
    spaceId: r.spaceId,
    spaceName: ctx.space.name,
    taskNo: r.taskNo,
    title: await content(ctx, "work_orders", r.workId).open("title", r.title),
    leadBot: { id: r.bot, name: r.bot_name },
    businessState: r.businessState,
    executionState: waiting ? "needs_human" : r.executionState,
    openDecisionCount: r.openDecisionCount ?? 0,
    pendingDecision: r.pendingDecision ?? null,
    currentAttemptNo: r.currentAttemptNo,
    stepProgress: { done: r.done, total: r.total },
    blockedReason: waiting ? "等待人工决策：" + waiting.question : r.blockedReason,
    nextAction: waiting ? "请前往任务中心「需要我」完成决策" : r.nextAction,
    dueLocalDate: null,
    dueSpaceTz: null,
    sourceKind: r.sourceKind,
    externalSource: r.externalSource,
    collabMechanism: r.collabMechanism,
    mine: owner || reviewer || r.myOpenDecisions > 0,
    parentRef: r.parent_id && r.parent_no ? { workId: r.parent_id, taskNo: r.parent_no } : null,
    goalRef: r.goal_id && r.goal_no ? { goalId: r.goal_id, goalNo: r.goal_no } : null,
    allowedActions: allowedActions(r.businessState, owner, reviewer, r.rights, permissions),
  };
}
export async function detailProjection(
  ctx: Context,
  id: string,
  permissions: NonNullable<Parameters<typeof allowedActions>[4]>,
) {
  const [row] = await scan(ctx, id);
  check(row, 404);
  return project(ctx, row, permissions);
}
export async function workOverview(
  ctx: Context,
  q: z.infer<typeof overviewQuery>,
): Promise<
  Omit<Wave5WorkOverview, "items"> & { items: (Wave5WorkItem | QuickItem)[]; needsMe: QuickItem[] }
> {
  const spaces = await visibleSpaces(ctx),
    locked = q.lockedSpaceId ?? (q.spaceId?.length === 1 ? q.spaceId[0] : undefined);
  const selected = locked ? [locked] : (q.spaceId ?? q.spaceIds?.split(","));
  check(!locked || !q.spaceId || q.spaceId.includes(locked), 400);
  const byHost = !!(q.threadId || q.messageId || q.assignmentId);
  const active = spaces.filter((s) => !selected || selected.includes(s.id));
  const hits = new Map<string, { key: string; item: Wave5WorkItem | QuickItem }>();
  const needsMe: QuickItem[] = [];
  const counts = {
    total: 0,
    open: 0,
    pending_review: 0,
    approved: 0,
    returned: 0,
    mineDeduplicated: 0,
    incompleteIntents: 0,
    openDecisions: 0,
    myOpenDecisions: 0,
  };
  for (const space of active) {
    const scoped = await authorizeReadOnly(
      ctx.tx,
      { org: ctx.org, userId: ctx.userId, spaceId: space.id },
      ctx.ring,
    );
    if ("sessionId" in ctx) Object.assign(scoped, { sessionId: ctx.sessionId });
    if (!byHost && !q.workId && !q.botId) {
      const intents = await ctx.tx.query<{ n: number }>(
        "SELECT count(*)::int n FROM torchling_governance.a_w5_work_intents WHERE org=$1 AND space_id=$2 AND creator_id=$3 AND state='incomplete'",
        [ctx.org, space.id, ctx.userId],
      );
      counts.incompleteIntents += intents.rows[0]?.n ?? 0;
    }
    if (!byHost && !q.externalSource) {
      for (const item of await quickRows(scoped, undefined, q.botId)) {
        if (q.workId && !q.workId.includes(item.workId)) continue;
        if (item.parked && q.includeParked === false) continue;
        if (item.needsMe) needsMe.push(item);
        if (
          (q.state && item.businessState !== q.state) ||
          (q.q &&
            ![
              item.title,
              item.statusNote,
              item.assignee.name,
              item.reviewer.name,
              item.leadBot?.name ?? "",
            ].some((s) =>
              s
                .normalize("NFKC")
                .toLowerCase()
                .includes(q.q?.normalize("NFKC").toLowerCase() ?? ""),
            ))
        )
          continue;
        const key = Buffer.from(JSON.stringify([item.updated, item.workId])).toString("base64url");
        hits.set(item.workId, { key, item });
        counts.total++;
        counts.mineDeduplicated++;
        counts[item.businessState]++;
      }
    }
    for (const row of await scan(scoped, null, q.botId)) {
      if (
        hits.has(row.workId) ||
        (q.workId && !q.workId.includes(row.workId)) ||
        (byHost &&
          (!row.host ||
            (q.botId && q.botId !== row.bot) ||
            (q.threadId && q.threadId !== row.thread) ||
            (q.messageId && !q.messageId.includes(row.message)) ||
            (q.assignmentId && q.assignmentId !== row.assignment))) ||
        (q.externalSource && row.externalSource !== q.externalSource) ||
        (q.state && row.businessState !== q.state)
      )
        continue;
      const item = await project(scoped, row);
      if (
        (q.mine === "true" && !item.mine) ||
        (q.q &&
          ![item.title, item.taskNo, item.leadBot.name].some((s) =>
            s
              .normalize("NFKC")
              .toLowerCase()
              .includes(q.q?.normalize("NFKC").toLowerCase() ?? ""),
          ))
      )
        continue;
      const key = Buffer.from(JSON.stringify([row.updated, row.workId])).toString("base64url");
      hits.set(row.workId, { key, item });
      counts.total++;
      counts.openDecisions += item.openDecisionCount;
      counts.myOpenDecisions += row.myOpenDecisions ?? 0;
      counts[item.businessState]++;
      if (item.mine) counts.mineDeduplicated++;
    }
  }
  await bindSpace(ctx.tx, ctx);
  const all = [...hits.values()].sort((a, b) =>
    Buffer.compare(Buffer.from(b.key, "base64url"), Buffer.from(a.key, "base64url")),
  );
  const offset = q.cursor ? all.findIndex((h) => h.key === q.cursor) + 1 : 0;
  check(!q.cursor || offset > 0, 409);
  const page = all.slice(offset, offset + q.limit);
  return {
    ok: true,
    scope: locked ? "locked" : selected ? "selected" : "allVisible",
    lockedSpaceId: locked ?? null,
    spaceRevoked: !!locked && !active.length,
    visibleSpaces: spaces,
    needsMe: needsMe.sort(
      (a, b) =>
        Number(!a.dueAt) - Number(!b.dueAt) ||
        (a.dueAt ?? "").localeCompare(b.dueAt ?? "") ||
        a.workId.localeCompare(b.workId),
    ),
    counts,
    groups: active
      .map((s) => ({
        spaceId: s.id,
        spaceName: s.name,
        count: all.filter((h) => h.item.spaceId === s.id).length,
      }))
      .filter((g) => g.count > 0),
    items: page.map((h) => h.item),
    nextCursor: offset + page.length < all.length ? (page.at(-1)?.key ?? null) : null,
  };
}
