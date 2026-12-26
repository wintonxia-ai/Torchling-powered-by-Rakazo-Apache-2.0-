import type { PrismaClient } from "@rakazo/db";
import { Prisma, runAsSystem, runAsTenant, THREAD_LOCK_TRANSACTION_OPTIONS } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { Card } from "./briefing-digest.js";
import { proactiveClient } from "./briefing-digest.js";
import { gateProactiveDelivery } from "./proactive-gate.js";
import type { Notice, ProactiveActor } from "./proactive-store.js";
import { proactiveReady } from "./proactive-store.js";

type Target = {
  org: string;
  userId: string;
  spaceId: string;
  home: string;
  main: string;
  privateSpace: boolean;
};
type Sources = {
  tasks: boolean;
  goals: boolean;
  rounds: boolean;
  notes: boolean;
  decisions: boolean;
  mail: boolean;
};
type Candidate = Notice & ProactiveActor;
type Persist = (tx: Prisma.TransactionClient, card: Card) => Promise<() => Promise<void>>;

// Only enumerate active memberships under the worker identity. The Wave 5
// policies require a real user, space, org and bypass OFF even for a worker.
async function discover(prisma: PrismaClient, org: string) {
  return prisma.$transaction(async (tx) => {
    if (!(await proactiveReady(proactiveClient(tx)))) return;
    const [sources] = await tx.$queryRaw<Sources[]>`
      SELECT EXISTS (SELECT FROM pg_attribute
         WHERE attrelid=to_regclass('torchling_planner.quick_work')
           AND attname='parked_at' AND NOT attisdropped) tasks,
        to_regclass('torchling_governance.goals') IS NOT NULL goals,
        to_regclass('torchling_governance.goal_rounds') IS NOT NULL rounds,
        to_regclass('torchling_governance.goal_notes') IS NOT NULL notes,
        to_regclass('torchling_governance.a_w5_work_decisions') IS NOT NULL decisions,
        to_regclass('public.bot_email_messages') IS NOT NULL mail`;
    if (!sources) return;
    const targets = await tx.$queryRaw<Target[]>`
      SELECT h.org,h.uid "userId",sm."spaceId",h.space AS home,h.main_bot AS main,
        (s.id=h.space OR EXISTS(SELECT FROM torchling_governance.ai_organizations a
          WHERE a.org=h.org AND a.owner_id=h.uid AND a.space_id=s.id)) AS "privateSpace"
      FROM torchling_governance.personal_workspaces h
      JOIN public.space_members sm ON sm."organizationId"=h.org AND sm."userId"=h.uid
      JOIN public.spaces s ON s.id=sm."spaceId" AND s."organizationId"=h.org
      JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid
      JOIN public."user" u ON u.id=h.uid
      WHERE h.org=${org} AND h.main_bot IS NOT NULL AND public.app_rls_bypass()
        AND m.role IN ('owner','admin','member') AND sm.role IN ('owner','member')
        AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL AND u."deactivatedAt" IS NULL
      ORDER BY h.uid,sm."spaceId"`;
    return { targets, sources };
  });
}

async function deadlines(
  tx: Prisma.TransactionClient,
  { org, userId, spaceId, main, home, privateSpace }: Target,
  sources: Sources,
  now: Date,
) {
  // Prisma binds Date as a UTC wall timestamp. Keep comparisons and gate
  // receipts independent of the connection's default time zone.
  await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('TimeZone','UTC',true)`;
  const rows: Candidate[] = [];
  // A project task can have no Bot, or a shared one. Its assignee's
  // private home is the only fallback, never the project's chat.
  const actor = (bot: string | null) => ({
    org,
    userId,
    spaceId: privateSpace && bot ? spaceId : home,
    sourceBotId: privateSpace && bot ? bot : main,
  });
  if (sources.decisions) {
    const open = await tx.$queryRaw<{ id: string; bot: string }[]>`
      SELECT d.decision_id::text id,d.requester_bot_id bot
      FROM torchling_governance.a_w5_work_decisions d
      WHERE d.org_id=${org} AND d.space_id=${spaceId} AND d.target_user_id=${userId}
        AND d.status='open' AND d.created_at<=${now}::timestamptz-interval '24 hours'
        AND NOT EXISTS (SELECT FROM torchling_governance.a_proactive_digest_queue q
          WHERE q.org_id=d.org_id AND q.recipient_user_id=d.target_user_id
          AND q.dedupe_key='decision:'||d.decision_id::text)
      ORDER BY d.created_at,d.decision_id`;
    for (const d of open)
      rows.push({
        ...actor(d.bot),
        source: "decision_l2",
        refKind: "decision",
        refId: d.id,
        dedupeKey: `decision:${d.id}`,
        title: "有一项决策已等待 24 小时，请到行动箱拍板。",
      });
  }
  if (sources.tasks) {
    const due = await tx.$queryRaw<{ id: string; key: string; bot: string | null }[]>`
      SELECT q.id::text, k.key, b.id bot
      FROM torchling_planner.quick_work q
      CROSS JOIN LATERAL (SELECT 'quick:'||q.id||':'||extract(epoch FROM q.due_at) AS key) k
      LEFT JOIN public.bots b ON b.id=q.bot_id AND b."spaceId"=q.space_id
        AND b."userId"=q.assignee_id AND b."archivedAt" IS NULL
      WHERE q.org=${org} AND q.space_id=${spaceId} AND q.assignee_id=${userId}
        AND q.state IN ('open','returned') AND q.parked_at IS NULL AND q.due_at IS NOT NULL
        AND q.due_at<=${now}::timestamptz+interval '24 hours'
        AND NOT EXISTS (SELECT FROM torchling_governance.a_proactive_digest_queue e
          WHERE e.org_id=q.org AND e.recipient_user_id=q.assignee_id AND e.dedupe_key=k.key)
      ORDER BY q.due_at,q.id`;
    for (const q of due)
      rows.push({
        ...actor(q.bot),
        source: "wave5_deadline",
        refKind: "quick_work",
        refId: q.id,
        dedupeKey: q.key,
        title: "有任务临近截止或已到期，请查看待办。",
      });
  }
  if (sources.goals) {
    const due = await tx.$queryRaw<{ id: string; key: string; bot: string }[]>`
      SELECT g.id::text,g.bot_id bot,k.key
      FROM torchling_governance.goals g
      CROSS JOIN LATERAL (SELECT greatest(g.updated_at
        ${
          sources.rounds
            ? Prisma.sql`, (SELECT max(r.created_at) FROM torchling_governance.goal_rounds r
        WHERE r.org=g.org AND r.space_id=g.space_id AND r.owner_id=g.owner_id AND r.goal_id=g.id)`
            : Prisma.empty
        }
        ${
          sources.notes
            ? Prisma.sql`, (SELECT max(n.created_at) FROM torchling_governance.goal_notes n
        WHERE n.org=g.org AND n.space_id=g.space_id AND n.owner_id=g.owner_id AND n.goal_id=g.id)`
            : Prisma.empty
        }
        ) AS reviewed) a
      CROSS JOIN LATERAL (SELECT 'goal:'||g.id||':'||extract(epoch FROM a.reviewed) AS key) k
      WHERE g.org=${org} AND g.space_id=${spaceId} AND g.owner_id=${userId}
        AND g.status='active' AND g.cadence<>'on-demand'
        AND a.reviewed + CASE g.cadence WHEN 'daily' THEN interval '1 day'
          WHEN 'weekly' THEN interval '7 days' WHEN 'monthly' THEN interval '1 month'
          WHEN 'quarterly' THEN interval '3 months' END <= ${now}::timestamptz
        AND NOT EXISTS (SELECT FROM torchling_governance.a_proactive_digest_queue e
          WHERE e.org_id=g.org AND e.recipient_user_id=g.owner_id AND e.dedupe_key=k.key)
      ORDER BY a.reviewed,g.id`;
    for (const g of due)
      rows.push({
        ...actor(g.bot),
        source: "goal_cadence",
        refKind: "goal",
        refId: g.id,
        dedupeKey: g.key,
        title: "目标复盘周期已到，请更新进展。",
      });
  }
  return rows;
}

export function matchesVipSender(sender: string, rules: unknown) {
  if (!Array.isArray(rules)) return false;
  const address = sender.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0 || address.indexOf("@") !== at) return false;
  const domain = address.slice(at + 1);
  return rules.some((value: unknown) => {
    if (typeof value !== "string") return false;
    const rule = value.trim().toLowerCase();
    return !!domain && (rule === address || rule === domain || rule === `@${domain}`);
  });
}

async function overdueMail(tx: Prisma.TransactionClient, org: string, now: Date) {
  // Only authenticated VIP receipts created on inbound. A later outbound
  // message counts only in that mailbox and with a matching References id.
  return tx.$queryRaw<(ProactiveActor & { id: string; rules: unknown })[]>`
    SELECT q.org_id org,q.recipient_user_id "userId",q.space_id "spaceId",
      q.source_bot_id "sourceBotId",m.id,p.vip_sender_rules rules
    FROM torchling_governance.a_proactive_digest_queue q
    JOIN public.bot_email_messages m ON m.id=q.ref_id AND m."botId"=q.source_bot_id AND m."spaceId"=q.space_id
    JOIN public.bots b ON b.id=m."botId" AND b."spaceId"=m."spaceId" AND b."userId"=q.recipient_user_id
    JOIN public.spaces s ON s.id=b."spaceId" AND s."organizationId"=q.org_id
    JOIN torchling_governance.a_proactive_user_settings p ON p.org_id=q.org_id AND p.user_id=q.recipient_user_id
    WHERE q.org_id=${org} AND q.source_kind='mail_signal' AND q.ref_kind='vip_mail' AND q.status<>'expired'
      AND m.verified AND NOT m.sent AND m."messageId" IS NOT NULL AND b."archivedAt" IS NULL
      AND m."receivedAt" <= (${now.toISOString()}::timestamptz AT TIME ZONE 'UTC') - interval '24 hours'
      AND NOT EXISTS (SELECT FROM public.bot_email_messages r WHERE r."botId"=m."botId"
        AND r."spaceId"=m."spaceId" AND r.sent AND r."receivedAt">=m."receivedAt"
        AND m."messageId"=ANY(r."references"))
      AND NOT EXISTS (SELECT FROM torchling_governance.a_proactive_digest_queue e
        WHERE e.org_id=q.org_id AND e.recipient_user_id=q.recipient_user_id AND e.dedupe_key='vip-overdue:'||m.id)`;
}

async function deliver(prisma: PrismaClient, item: Candidate, now: Date, persist: Persist) {
  const afterCommit = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('TimeZone','UTC',true)`;
    let notify: (() => Promise<void>) | undefined;
    await gateProactiveDelivery(proactiveClient(tx), { ...item, now }, async (_, alert) => {
      notify = await persist(tx, {
        org: item.org,
        userId: item.userId,
        spaceId: alert.exitSpaceId,
        botId: alert.exitBotId,
        key: `proactive:${alert.id}`,
        text: alert.title,
      });
    });
    return notify;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  await afterCommit?.();
}

export async function reconcileWave5Deadlines(
  prisma: PrismaClient,
  org: string,
  persist: Persist,
  now = new Date(),
) {
  // A failed source or home does not prevent independent recipients or
  // the P2 briefing job from running. Never log payloads or query errors.
  let failures = 0;
  await runAsSystem("dispatch due private Wave 5 and VIP reminders", async () => {
    const scope = await discover(prisma, org);
    if (!scope) return;
    const { sources, targets } = scope;
    for (const target of targets) {
      try {
        const items = await runAsTenant({ spaceId: target.spaceId, userId: target.userId }, () =>
          prisma.$transaction((tx) => deadlines(tx, target, sources, now)),
        );
        for (const item of items) {
          try {
            await deliver(prisma, item, now, persist);
          } catch {
            failures++;
          }
        }
      } catch {
        failures++;
      }
    }
    if (!sources.mail) return;
    const messages = await overdueMail(prisma, org, now);
    for (const m of messages) {
      try {
        // Use Prisma for the encrypted sender. Never load subject or body.
        const mail = await prisma.botEmailMessage.findFirst({
          where: {
            id: m.id,
            botId: m.sourceBotId,
            spaceId: m.spaceId,
            verified: true,
            sent: false,
          },
          select: { fromAddress: true },
        });
        if (!mail || !matchesVipSender(mail.fromAddress, m.rules)) continue;
        await deliver(
          prisma,
          {
            org,
            userId: m.userId,
            spaceId: m.spaceId,
            sourceBotId: m.sourceBotId,
            source: "vip_overdue_l2",
            refKind: "mail",
            refId: m.id,
            dedupeKey: `vip-overdue:${m.id}`,
            title: "重要客户邮件已超过 24 小时未回复，请查看收件箱。",
          },
          now,
          persist,
        );
      } catch {
        failures++;
      }
    }
  }).catch(() => {
    failures++;
  });
  if (failures) getLogger().warn("proactive sweep incomplete", { failures });
}
