import type { ProactiveOrgPolicy, ProactiveSettings, ProactiveSource } from "@rakazo/core";
import { proactiveDay, proactiveDefaults, proactiveOrgDefaults } from "@rakazo/core";
import type { Pool, PoolClient } from "@rakazo/db";

export type Recipient = { org: string; userId: string };
export type ProactiveActor = Recipient & { spaceId: string; sourceBotId: string };
export type Notice = {
  source: ProactiveSource;
  dedupeKey: string;
  title: string;
  summary?: string;
  refKind?: string;
  refId?: string;
};

export async function proactiveTransaction<T>(pool: Pool, work: (tx: PoolClient) => Promise<T>) {
  const tx = await pool.connect();
  let broken = false;
  try {
    await tx.query("BEGIN");
    const result = await work(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw error;
  } finally {
    tx.release(broken);
  }
}

export async function proactiveReady(tx: PoolClient) {
  const { rows } = await tx.query<{ ready: boolean }>(`SELECT
   to_regclass('torchling_governance.a_proactive_org_policies') IS NOT NULL AND
   to_regclass('torchling_governance.a_proactive_user_settings') IS NOT NULL AND
   to_regclass('torchling_governance.a_proactive_digest_queue') IS NOT NULL AND
   to_regclass('torchling_governance.a_proactive_routine_offers') IS NOT NULL AS ready`);
  return rows[0]?.ready === true;
}

// Serialize first writes too, when there is no settings row to lock yet.
export async function lockProactive(tx: PoolClient, { org, userId }: Recipient) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,59))", [
    JSON.stringify([org, userId]),
  ]);
}

export async function orgPolicy(tx: PoolClient, org: string) {
  const { rows } = await tx.query<ProactiveOrgPolicy>(
    `SELECT
 monthly_proactive_cap_cny::float8 AS "monthlyProactiveCapCny",
 monthly_proactive_token_cap::float8 AS "monthlyProactiveTokenCap",
 default_user_monthly_cap_cny::float8 AS "defaultUserMonthlyCapCny",
 default_user_monthly_token_cap::float8 AS "defaultUserMonthlyTokenCap",
 default_bot_daily_cap AS "defaultBotDailyCap"
 FROM torchling_governance.a_proactive_org_policies WHERE org_id=$1`,
    [org],
  );
  return rows[0] ?? { ...proactiveOrgDefaults };
}

export async function saveOrgPolicy(
  tx: PoolClient,
  { org, userId }: Recipient,
  p: ProactiveOrgPolicy,
) {
  await tx.query(
    `INSERT INTO torchling_governance.a_proactive_org_policies
 (org_id,monthly_proactive_cap_cny,monthly_proactive_token_cap,default_user_monthly_cap_cny,
 default_user_monthly_token_cap,default_bot_daily_cap,updated_by)
 VALUES ($1,$2,$3,$4,$5,$6,$7)
 ON CONFLICT (org_id) DO UPDATE SET monthly_proactive_cap_cny=$2, monthly_proactive_token_cap=$3,
 default_user_monthly_cap_cny=$4, default_user_monthly_token_cap=$5,default_bot_daily_cap=$6,
 updated_by=$7,updated_at=clock_timestamp()`,
    [
      org,
      p.monthlyProactiveCapCny,
      p.monthlyProactiveTokenCap,
      p.defaultUserMonthlyCapCny,
      p.defaultUserMonthlyTokenCap,
      p.defaultBotDailyCap,
      userId,
    ],
  );
}

export async function userSettings(
  tx: PoolClient,
  { org, userId }: Recipient,
  policy: ProactiveOrgPolicy,
) {
  const { rows } = await tx.query<ProactiveSettings>(
    `SELECT
 quiet_enabled AS "quietEnabled",quiet_start_min AS "quietStartMin",quiet_end_min AS "quietEndMin",
 quiet_weekends AS "quietWeekends",digest_enabled AS "digestEnabled",morning_digest_min AS "morningDigestMin",
 evening_digest_min AS "eveningDigestMin",bot_daily_proactive_cap AS "botDailyProactiveCap",
 monthly_proactive_cap_cny::float8 AS "monthlyProactiveCapCny",
 monthly_proactive_token_cap::float8 AS "monthlyProactiveTokenCap",
 routine_offer_enabled AS "routineOfferEnabled",vip_sender_rules AS "vipSenderRules"
 FROM torchling_governance.a_proactive_user_settings WHERE org_id=$1 AND user_id=$2`,
    [org, userId],
  );
  return rows[0] ?? { ...proactiveDefaults, botDailyProactiveCap: policy.defaultBotDailyCap };
}

export async function saveUserSettings(
  tx: PoolClient,
  { org, userId }: Recipient,
  s: ProactiveSettings,
) {
  await tx.query(
    `INSERT INTO torchling_governance.a_proactive_user_settings
 (org_id,user_id,quiet_enabled,quiet_start_min,quiet_end_min,quiet_weekends,digest_enabled,
 morning_digest_min,evening_digest_min,bot_daily_proactive_cap,monthly_proactive_cap_cny,
 monthly_proactive_token_cap,routine_offer_enabled,vip_sender_rules)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb)
 ON CONFLICT (org_id,user_id) DO UPDATE SET quiet_enabled=$3,quiet_start_min=$4,
 quiet_end_min=$5,quiet_weekends=$6,digest_enabled=$7,morning_digest_min=$8,evening_digest_min=$9,
 bot_daily_proactive_cap=$10,monthly_proactive_cap_cny=$11,monthly_proactive_token_cap=$12,
 routine_offer_enabled=$13,vip_sender_rules=$14::jsonb,updated_at=clock_timestamp()`,
    [
      org,
      userId,
      s.quietEnabled,
      s.quietStartMin,
      s.quietEndMin,
      s.quietWeekends,
      s.digestEnabled,
      s.morningDigestMin,
      s.eveningDigestMin,
      s.botDailyProactiveCap,
      s.monthlyProactiveCapCny,
      s.monthlyProactiveTokenCap,
      s.routineOfferEnabled,
      JSON.stringify(s.vipSenderRules),
    ],
  );
}

export async function monthlyUsage(tx: PoolClient, { org, userId }: Recipient, now: Date) {
  const {
    rows: [row],
  } = await tx.query<{
    month_key: string;
    user_cny: string;
    user_tokens: string;
    org_cny: string | null;
    org_tokens: string | null;
  }>("SELECT * FROM torchling_governance.proactive_month_usage($1,$2,$3)", [org, userId, now]);
  if (!row) throw new Error("Missing proactive usage aggregate");
  return {
    month: row.month_key,
    user: { costCny: Number(row.user_cny), tokens: Number(row.user_tokens) },
    org:
      row.org_cny === null
        ? null
        : { costCny: Number(row.org_cny), tokens: Number(row.org_tokens) },
  };
}

export async function dailyCount(
  tx: PoolClient,
  a: ProactiveActor,
  now: Date,
  zone: string | null,
) {
  const { start, end } = proactiveDay(now, zone);
  const { rows } = await tx.query<{ count: number }>(
    `SELECT count(*)::int AS count
 FROM torchling_governance.a_proactive_digest_queue
 WHERE org_id=$1 AND recipient_user_id=$2 AND source_bot_id=$3
 AND tier='L1' AND status IN ('pending','dispatched') AND source_kind<>'budget_notice'
 AND created_at>=$4 AND created_at<$5`,
    [a.org, a.userId, a.sourceBotId, start, end],
  );
  return rows[0]?.count ?? 0;
}

export async function enqueueNotice(
  tx: PoolClient,
  a: ProactiveActor,
  n: Notice,
  decision: {
    exit: string | null;
    tier: "L0" | "L1" | "L2";
    reason: string;
    now: Date;
    release: Date | null;
  },
) {
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO torchling_governance.a_proactive_digest_queue
 (org_id,recipient_user_id,space_id,source_bot_id,exit_bot_id,source_kind,tier,status,
 gate_reason,dedupe_key,title,summary,ref_kind,ref_id,release_after,created_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,left($11,200),left($12,800),$13,$14,$15,$16)
 ON CONFLICT (org_id,recipient_user_id,dedupe_key) DO NOTHING RETURNING id`,
    [
      a.org,
      a.userId,
      a.spaceId,
      a.sourceBotId,
      decision.exit,
      n.source,
      decision.tier,
      decision.release ? "pending" : "suppressed",
      decision.reason,
      n.dedupeKey,
      n.title,
      n.summary ?? "",
      n.refKind,
      n.refId,
      decision.release ?? decision.now,
      decision.now,
    ],
  );
  return rows[0]?.id;
}

export async function markDispatched(tx: PoolClient, ids: string[], now: Date) {
  const result = await tx.query(
    `UPDATE torchling_governance.a_proactive_digest_queue
 SET status='dispatched',dispatched_at=$2 WHERE id=ANY($1::uuid[]) AND status='pending'`,
    [ids, now],
  );
  if (result.rowCount !== ids.length)
    throw new Error("Proactive dispatch lost its pending records");
}

export async function insertRoutineOffer(tx: PoolClient, a: ProactiveActor, hash: string) {
  const result = await tx.query(
    `INSERT INTO torchling_governance.a_proactive_routine_offers
 (org_id,user_id,bot_id,pattern_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
    [a.org, a.userId, a.sourceBotId, hash],
  );
  return result.rowCount === 1;
}
export async function respondToOffer(
  tx: PoolClient,
  a: Recipient,
  input: { botId: string; patternHash: string; status: "accepted" | "declined" },
) {
  const result = await tx.query(
    `UPDATE torchling_governance.a_proactive_routine_offers
 SET status=$5,responded_at=clock_timestamp()
 WHERE org_id=$1 AND user_id=$2 AND bot_id=$3 AND pattern_hash=$4 AND status='offered'`,
    [a.org, a.userId, input.botId, input.patternHash, input.status],
  );
  return result.rowCount === 1;
}
