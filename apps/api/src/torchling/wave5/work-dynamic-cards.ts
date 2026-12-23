import { randomUUID } from "node:crypto";
import type {
  Wave5Origin,
  Wave5WorkCard,
} from "../../../../../packages/contracts/src/torchling-wave5-work.js";
import { candidates } from "../../routes/torchling-work/access.js";
import type { Context, Source } from "../../routes/torchling-work/model.js";
import { check } from "../../routes/torchling-work/model.js";
import { groupKind } from "./group-intake-bridge.js";
export type Anchor = { kind: Wave5Origin; source: Source | null; bot: string };
// Resolve each dimension before reserving anything. The write path verifies
// the winner again with the legacy authority (including group membership).
export async function resolveAnchor(ctx: Context, a: Anchor) {
  const { org, spaceId, userId, tx } = ctx;
  const {
    rows: [scope],
  } = await tx.query<{ action: boolean; bot: boolean }>(
    `SELECT
 EXISTS(SELECT FROM torchling_governance.visible_workspaces($1,$3) v JOIN public.space_members sm ON sm."spaceId"=v.id
 WHERE v.id=$2 AND sm."organizationId"=$1 AND sm."userId"=$3 AND sm.role IN ('member','owner') AND (v.kind<>'shared' OR v.manager)) AS action,
 EXISTS(SELECT FROM public.bots b JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=$1
 JOIN torchling_governance.visible_workspaces($1,$3) v ON v.id=$2
 WHERE b.id=$4 AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 AND ((b."spaceId"=$2 AND torchling_governance.bot_access_workspace($1,$3,b.id,b."spaceId")=$2)
 OR (v.kind IN ('project','shared') AND EXISTS(SELECT FROM torchling_governance.public_bot_catalog cat
 JOIN torchling_governance.public_chat_state st USING (org,bot)
 WHERE cat.org=$1 AND cat.bot=b.id AND cat.space=s.id AND st.reason IS NULL
 AND torchling_governance.bot_access_workspace($1,$3,b.id,b."spaceId")=cat.catalog)))) AS bot`,
    [org, spaceId, userId, a.bot],
  );
  if (scope?.action && !scope.bot && a.kind === "manual" && !a.source) {
    const allowed = await tx.query(
      "SELECT FROM torchling_planner.eligible_bots() WHERE id=$1 AND kind='公共岗'",
      [a.bot],
    );
    scope.bot = !!allowed.rowCount;
  }
  let thread = !a.source && (a.kind === "manual" || a.kind === "routine");
  if (a.source) {
    const args = [org, spaceId, userId, a.bot, a.source.threadId, a.source.messageId];
    if (a.kind === "messaging" || a.kind === "workbench") {
      const match = await tx.query(
        `SELECT 1 FROM public.threads t JOIN public.messages m ON m."threadId"=t.id
 WHERE t."spaceId"=$2 AND t."userId"=$3 AND t."botId"=$4 AND t.id=$5 AND m.id=$6 AND t."groupId" IS NULL
 UNION ALL SELECT 1 FROM torchling_governance.bot_dm d JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
 JOIN public.bots b ON b.id=d.bot
 WHERE d.org=$1 AND d.member_id=$3 AND d.bot=$4 AND d.id::text=$5 AND t.seq::text=$6 AND t.state='done'
 AND torchling_governance.bot_access_workspace($1,$3,d.bot,b."spaceId")=$2
 AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text)`,
        args,
      );
      thread = match.rowCount === 1;
    } else if (a.kind === groupKind(a.source)) {
      const match = await tx.query(
        a.kind === "managed_group"
          ? `SELECT FROM torchling_governance.group_conversations c
 JOIN torchling_governance.group_readable_messages m USING(org,space_id,group_id)
 WHERE c.org=$1 AND c.space_id=$2 AND c.thread_id=$5 AND m.message_id=$6
 AND (SELECT count(DISTINCT p.kind) FROM torchling_governance.group_participants p WHERE p.org=c.org AND p.space_id=c.space_id
 AND p.group_id=c.group_id AND p.left_at IS NULL AND p.revoked_at IS NULL
 AND ((p.kind='human' AND p.subject_id=$3) OR (p.kind='bot' AND p.subject_id=$4)))=2`
          : `SELECT FROM public.chat_groups g JOIN public.threads t ON t."groupId"=g.id AND t."spaceId"=g."spaceId"
 JOIN public.messages m ON m."threadId"=t.id JOIN public.chat_group_members gm ON gm."groupId"=g.id
 JOIN public.spaces s ON s.id=g."spaceId"
 WHERE s."organizationId"=$1 AND g."spaceId"=$2 AND g."userId"=$3 AND t."userId"=$3 AND gm."botId"=$4
 AND t.id=$5 AND m.id=$6 AND g."archivedAt" IS NULL AND m.role IN ('user','bot')`,
        args,
      );
      thread = match.rowCount === 1;
    }
  }
  return { action: scope?.action, bot: scope?.bot, thread };
}
export async function mappedBot(ctx: Context, a: Anchor) {
  const match = await resolveAnchor(ctx, a);
  if (!match.bot || !match.thread || !match.action) return;
  const group = a.kind === "managed_group" || a.kind === "native_group";
  return (await candidates(ctx, group ? a.source : null))?.bots.find((b) => b.id === a.bot);
}
export function host(kind: Wave5Origin) {
  if (kind === "messaging") return "service_message";
  if (kind === "managed_group" || kind === "native_group" || kind === "workbench") return kind;
  return null;
}
export async function anchorCard(
  ctx: Context,
  a: Anchor,
  binding: { intentId: string | null; workId: string | null; revision: number },
) {
  const kind = host(a.kind);
  if (!kind || !a.source) return;
  const saved = await ctx.tx.query(
    `INSERT INTO torchling_governance.a_w5_work_dynamic_cards AS c
 (id,org,space_id,host_kind,thread_id,message_id,intent_id,work_id,latest_revision,creator_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
 ON CONFLICT (org,space_id,host_kind,thread_id,message_id) DO UPDATE
 SET work_id=EXCLUDED.work_id,latest_revision=greatest(c.latest_revision,EXCLUDED.latest_revision),updated_at=clock_timestamp()
 WHERE c.creator_id=EXCLUDED.creator_id AND c.intent_id IS NOT DISTINCT FROM EXCLUDED.intent_id
 AND (c.work_id IS NULL OR c.work_id=EXCLUDED.work_id)`,
    [
      randomUUID(),
      ctx.org,
      ctx.spaceId,
      kind,
      a.source.threadId,
      a.source.messageId,
      binding.intentId,
      binding.workId,
      binding.revision,
      ctx.userId,
    ],
  );
  check(saved.rowCount === 1);
}
export async function dynamicCard(ctx: Context, kind: Wave5WorkCard["hostKind"], source: Source) {
  const {
    rows: [row],
  } = await ctx.tx.query<{
    workId: string | null;
    intentId: string | null;
    bot: string;
    taskNo: string;
    latestRevision: number;
    businessState: string;
  }>(
    `SELECT c.work_id "workId",c.intent_id "intentId",coalesce(w.lead_bot_id,i.lead_bot_id) bot,
 coalesce(e.task_no,i.reserved_display_code) "taskNo",greatest(c.latest_revision,w.revision,i.intent_revision) "latestRevision",
 coalesce(w.state,i.state) "businessState" FROM torchling_governance.a_w5_work_dynamic_cards c
 LEFT JOIN torchling_governance.a_w5_work_intents i ON i.id=c.intent_id AND i.state IN ('incomplete','ready_to_confirm')
 LEFT JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=c.work_id
 LEFT JOIN torchling_governance.work_orders w ON w.id=e.work_id
 WHERE c.org=$1 AND c.space_id=$2 AND c.host_kind=$3 AND c.thread_id=$4 AND c.message_id=$5`,
    [ctx.org, ctx.spaceId, kind, source.threadId, source.messageId],
  );
  check(row?.taskNo, 404);
  const match = await resolveAnchor(ctx, {
    kind: kind === "service_message" ? "messaging" : kind,
    source,
    bot: row.bot,
  });
  check(match.thread && match.action && match.bot, 404);
  return {
    ...row,
    ...source,
    spaceId: ctx.spaceId,
    hostKind: kind,
    draft: row.taskNo + " 补充要求 ",
    autoSend: false,
  };
}
