import type { ProactiveSource } from "@rakazo/core";
import { effectiveProactiveLimits, isQuietHours, proactiveDay } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import type { Recipient } from "./proactive-store.js";
import {
  lockProactive,
  markDispatched,
  orgPolicy,
  proactiveReady,
  proactiveTransaction,
  userSettings,
} from "./proactive-store.js";

type Entry = { source: ProactiveSource; title: string; summary: string };
type Card = Recipient & { spaceId: string; botId: string; key: string; text: string };
type PersistDigest = (tx: PoolClient, card: Card) => Promise<void>;

function group(source: ProactiveSource) {
  switch (source) {
    case "wave5_deadline":
    case "goal_cadence":
    case "followup_reminder":
    case "stale_task":
      return "任务与目标";
    case "evolution_proposal":
      return "进化提案";
    case "mail_signal":
    case "drive_doc_change":
      return "邮件与微盘";
    case "budget_notice":
      return "巡检预算";
    default:
      return "例行简报";
  }
}
export function briefingText(entries: Entry[], morning: boolean) {
  const sections = new Map<string, string[]>();
  for (const e of entries) {
    const heading = group(e.source);
    const lines = sections.get(heading) ?? [];
    lines.push(`• ${e.title}${e.summary ? `，${e.summary}` : ""}`);
    sections.set(heading, lines);
  }
  return [
    morning ? "早报" : "晚报",
    ...Array.from(sections, ([title, lines]) => [title, ...lines].join("\n")),
  ].join("\n\n");
}

async function deliver(tx: PoolClient, a: Recipient, now: Date, persist: PersistDigest) {
  await lockProactive(tx, a);
  const {
    rows: [home],
  } = await tx.query<{ timezone: string | null; space: string; bot: string }>(
    `SELECT u.timezone,h.space,b.id AS bot
 FROM torchling_governance.personal_workspaces h JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
 JOIN public.member m ON m."userId"=u.id AND m."organizationId"=h.org AND m.role IN ('owner','admin','member')
 JOIN public.spaces s ON s.id=h.space AND s."organizationId"=h.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 JOIN public.bots b ON b.id=h.main_bot AND b."spaceId"=s.id AND b."archivedAt" IS NULL
 WHERE h.org=$1 AND h.uid=$2`,
    [a.org, a.userId],
  );
  if (!home) return false;
  const policy = await orgPolicy(tx, a.org);
  const settings = await userSettings(tx, a, policy);
  const limits = effectiveProactiveLimits(settings, policy);
  if (
    !settings.digestEnabled ||
    !limits.botDailyProactiveCap ||
    isQuietHours(now, home.timezone, settings)
  )
    return false;
  const { minute, day, start, end } = proactiveDay(now, home.timezone);
  const morning = minute === settings.morningDigestMin;
  if (!morning && minute !== settings.eveningDigestMin) return false;
  const { rows: sent } = await tx.query<{ at: Date }>(
    `SELECT DISTINCT dispatched_at AS at
 FROM torchling_governance.a_proactive_digest_queue WHERE org_id=$1 AND recipient_user_id=$2
 AND tier='L1' AND status='dispatched' AND dispatched_at>=$3 AND dispatched_at<$4`,
    [a.org, a.userId, start, end],
  );
  if (
    sent.length >= limits.botDailyProactiveCap ||
    sent.some((r) => proactiveDay(r.at, home.timezone).minute === minute)
  )
    return false;
  const { rows } = await tx.query<Entry & { id: string }>(
    `SELECT id,source_kind AS source,title,summary
 FROM torchling_governance.a_proactive_digest_queue
 WHERE org_id=$1 AND recipient_user_id=$2 AND tier='L1' AND status='pending' AND release_after<=$3
 ORDER BY created_at,id FOR UPDATE SKIP LOCKED`,
    [a.org, a.userId, now],
  );
  if (!rows.length) return false;
  await persist(tx, {
    ...a,
    botId: home.bot,
    spaceId: home.space,
    key: `digest:${day}:${minute}`,
    text: briefingText(rows, morning),
  });
  await markDispatched(
    tx,
    rows.map((row) => row.id),
    now,
  );
  return true;
}

// One home card per local slot. Persist in the caller's transaction, so failed
// writes leave the whole group pending for the next sweep.
export function createBriefingDigestReconciler(pool: Pool, persist: PersistDigest) {
  return function reconcileBriefingDigests(now = new Date()) {
    return runAsSystem("merge due proactive briefings into private home cards", async () => {
      const recipients = await proactiveTransaction(pool, async (tx) => {
        if (!(await proactiveReady(tx))) return [];
        return (
          await tx.query<Recipient>(
            `SELECT DISTINCT org_id AS org,recipient_user_id AS "userId"
    FROM torchling_governance.a_proactive_digest_queue
    WHERE status='pending' AND tier='L1' AND release_after<=$1`,
            [now],
          )
        ).rows;
      });
      let total = 0;
      const failures: unknown[] = [];
      for (const recipient of recipients) {
        try {
          if (await proactiveTransaction(pool, (tx) => deliver(tx, recipient, now, persist)))
            total++;
        } catch (error) {
          // A failed home write rolls back only that recipient's rows.
          failures.push(error);
        }
      }
      if (failures.length === 1) throw failures[0];
      if (failures.length)
        throw new AggregateError(failures, "Unable to persist proactive digests");
      return total;
    });
  };
}
