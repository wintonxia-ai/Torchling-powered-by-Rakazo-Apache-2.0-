import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import type { PrismaClient } from "../database/client.js";
import { Prisma } from "../database/client.js";
import { runAsTenant } from "../database/row-security.js";

type Actor = { spaceId: string; userId: string };
type Action = {
  kind: "decision" | "approval" | "routine" | "proposal" | "unread";
  id: string;
  spaceId: string;
  title: string;
  botId: string | null;
  groupId: string | null;
  threadId?: string | null;
};
type Row = Action & { userId: string };

function groupInboxActions(actor: Actor, rows: Row[]) {
  const groups: Record<"decide" | "fix" | "suggest", Action[]> = {
    decide: [],
    fix: [],
    suggest: [],
  };
  for (const { userId, ...item } of rows) {
    if (userId !== actor.userId || item.spaceId !== actor.spaceId) continue;
    if (item.kind === "decision" || item.kind === "approval") groups.decide.push(item);
    else if (item.kind === "routine") groups.fix.push(item);
    else groups.suggest.push(item);
  }
  return groups;
}

/** Current tenant only. The native queries return identifiers and labels, never
 * message bodies, prompts, error traces, or the contents of approval cards. */
export function unifiedActionInbox(prisma: PrismaClient, actor: Actor, isolatedDrafts: boolean) {
  const { spaceId, userId } = actor;
  return runAsTenant(actor, () =>
    prisma.$transaction(
      async (tx) => {
        const [scope] = await tx.$queryRaw<{ org: string; decisions: boolean }[]>`
      SELECT set_config('app.org_id', s."organizationId", true) org,
        to_regclass('torchling_governance.a_w5_work_decisions') IS NOT NULL AS decisions
      FROM public.space_members sm JOIN public.spaces s
        ON s.id=sm."spaceId" AND s."organizationId"=sm."organizationId"
      JOIN public.member m ON m."userId"=sm."userId"
      JOIN public."user" u ON u.id=sm."userId" AND u."deactivatedAt" IS NULL
      WHERE sm."userId"=${userId} AND s.id=${spaceId} AND m."organizationId"=sm."organizationId"
        AND m.role IN ('owner','admin','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL`;
        if (!scope) return groupInboxActions(actor, []);

        const decisions = scope.decisions
          ? await tx.$queryRaw<Row[]>`
      SELECT 'decision' kind, d.decision_id::text id, d.space_id "spaceId", d.question title,
        NULL::text "botId", NULL::text "groupId", d.target_user_id "userId"
      FROM torchling_governance.a_w5_work_decisions d
      JOIN torchling_governance.work_orders w
        ON w.org=d.org_id AND w.space_id=d.space_id AND w.id=d.work_item_id
      WHERE d.org_id=${scope.org} AND d.space_id=${spaceId} AND d.target_user_id=${userId}
        AND d.status='open' AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL
      ORDER BY d.created_at, d.decision_id LIMIT 50`
          : [];

        const fixes = await tx.$queryRaw<Row[]>`
      SELECT 'routine' kind, r.id, r."spaceId", r.name title, r."botId", NULL::text "groupId", r."userId"
      FROM public.routines r JOIN public.bots b
        ON b.id=r."botId" AND b."spaceId"=r."spaceId" AND b."archivedAt" IS NULL
      LEFT JOIN LATERAL (
        SELECT status, "updatedAt", "wakeAt" FROM public.runs
        WHERE "routineId"=r.id AND "spaceId"=r."spaceId" AND "userId"=r."userId" AND "botId"=r."botId"
        ORDER BY "createdAt" DESC, id DESC LIMIT 1
      ) last_run ON true
      WHERE r."spaceId"=${spaceId} AND r."userId"=${userId}
        AND (r."failurePaused" OR (r.active AND (
          last_run.status IN ('failed','blocked','waiting_takeover')
          OR (last_run.status IN ('queued','leased','running')
            AND last_run."updatedAt" < now()-interval '30 minutes'
            AND (last_run."wakeAt" IS NULL OR last_run."wakeAt" <= now())))))
      ORDER BY r."failurePaused" DESC, last_run."updatedAt" DESC, r.id LIMIT 50`;

        const chats = await tx.$queryRaw<Row[]>`
      WITH visible AS (
        SELECT t.id, t."spaceId", t."botId", t."groupId", t."isHome", coalesce(b.name,g.name) title
        FROM public.threads t
        LEFT JOIN public.bots b ON b.id=t."botId" AND b."spaceId"=t."spaceId" AND b."archivedAt" IS NULL
        LEFT JOIN public.chat_groups g ON g.id=t."groupId" AND g."spaceId"=t."spaceId" AND g."archivedAt" IS NULL
        WHERE t."spaceId"=${spaceId} AND (t."isHome" OR t."userId"=${userId}) AND t."archivedAt" IS NULL AND t."helperBotId" IS NULL AND t."externalConversationId" IS NULL
          AND (b.id IS NOT NULL OR (g.id IS NOT NULL AND
            (SELECT count(*) FROM public.chat_group_members gm JOIN public.bots gb ON gb.id=gm."botId"
             WHERE gm."groupId"=g.id AND gb."spaceId"=t."spaceId" AND gb."archivedAt" IS NULL) >= ${GROUP_MEMBER_MIN}))
          ${
            isolatedDrafts
              ? Prisma.sql`AND NOT EXISTS (
            SELECT FROM public.tasks task JOIN torchling_governance.chat_task_grants grant_row
              ON grant_row.native_task_id=task.id WHERE task."threadId"=t.id)`
              : Prisma.empty
          }
      ), pending AS (
        SELECT DISTINCT ON (r.id)
          CASE WHEN ask ?| ARRAY['instructionUpdate','settingsUpdate','routineUpdate']
            THEN 'proposal' ELSE 'approval' END kind,
          m.id, t."spaceId", t.title, t."botId", t."groupId", r."userId", t.id thread,t."isHome", m."createdAt" stamp
        FROM visible t JOIN public.runs r ON r."threadId"=t.id AND r."spaceId"=t."spaceId"
        JOIN public.messages m ON m."threadId"=t.id AND m."runId"=r.id AND m.role='bot'
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.blocks)='array'
          THEN m.blocks ELSE '[]'::jsonb END) ask
        WHERE r."userId"=${userId} AND r.status='waiting_input' AND ask->>'kind'='ask'
          AND COALESCE(ask->>'status','pending')='pending'
        ORDER BY r.id, m.seq DESC
      ), combined AS (
        SELECT * FROM pending
        UNION ALL
        SELECT 'unread', latest.id, t."spaceId", t.title, t."botId", t."groupId", rd."userId", t.id,t."isHome", latest."createdAt"
        FROM visible t JOIN public.thread_reads rd ON rd."threadId"=t.id AND rd."spaceId"=t."spaceId"
        JOIN LATERAL (
          SELECT id, "createdAt" FROM public.messages
          WHERE "threadId"=t.id AND role='bot' AND seq>rd."lastReadSeq" ORDER BY seq DESC LIMIT 1
        ) latest ON true
        WHERE rd."userId"=${userId} AND rd.unread AND (rd."snoozedUntil" IS NULL OR rd."snoozedUntil" <= now())
          AND NOT EXISTS (SELECT FROM pending p WHERE p.thread=t.id)
      )
      SELECT kind, id, "spaceId", title, "botId", "groupId", "userId", CASE WHEN NOT "isHome" THEN thread END "threadId" FROM combined
      ORDER BY (kind='unread'), stamp DESC, id LIMIT 100`;
        return groupInboxActions(actor, [...decisions, ...fixes, ...chats]);
      },
      { isolationLevel: "RepeatableRead" },
    ),
  );
}
