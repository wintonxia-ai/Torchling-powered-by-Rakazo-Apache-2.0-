import type { Pool, PoolClient } from "pg";
import { createPool } from "../database/client.js";
import { runAsSystem } from "../database/row-security.js";
import { companyWorkspaceOrg } from "../spaces/company-workspace.js";
import type { TokenRate } from "./enterprise-spend.js";
import { referenceTokenRate, tokenMicrosCny, verifiedUsdProviders } from "./enterprise-spend.js";

export interface EnterpriseCall {
  probe?: boolean;
  callId: string;
  kind: "image" | "video" | "vision" | "chat";
  maxMicrosCny?: number;
  premiumActor?: string;
}
export interface EnterpriseHold {
  org: string;
  callId: string;
  month: string;
}

let runtime: Pool | undefined;
// Pi has no Prisma handle. A small, lazy pool uses the same keyed app context as createDb.
// Never use an owner URL, or treat a failed lookup as a missing budget.
function billingPool() {
  const url = process.env.DATABASE_URL;
  if (!url) throw Error("企业预算存储未配置");
  runtime ??= createPool(url, { poolMax: 2, applicationName: "enterprise-spend" });
  return runtime;
}

export function withEnterpriseLedger<T>(work: (client: PoolClient) => Promise<T>, pool?: Pool) {
  return runAsSystem("check the company spending ledger", async () => {
    const db = await (pool ?? billingPool()).connect();
    let broken = false;
    try {
      await db.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await db.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='8s'");
      const check = await db.query("SELECT public.app_rls_bypass() AS allowed");
      if (check.rows[0]?.allowed !== true) throw Error("企业预算存储未授权");
      const result = await work(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await db.query("ROLLBACK");
      } catch {
        broken = true;
      }
      throw error;
    } finally {
      db.release(broken);
    }
  });
}

function amount(micros: number) {
  if (!Number.isSafeInteger(micros) || micros < 0 || micros >= 100_000_000_000_000)
    throw Error("企业预算金额无效");
  return (micros / 1_000_000).toFixed(6);
}

export async function enterpriseTokenRate(
  provider: string,
  model: string,
  apiOrigin: string,
): Promise<TokenRate | undefined> {
  const org = companyWorkspaceOrg();
  if (!org) return;
  // Compatible model names alone are never evidence of a domestic tariff.
  const domestic =
    apiOrigin === "https://dashscope.aliyuncs.com"
      ? "dashscope"
      : apiOrigin === "https://ark.cn-beijing.volces.com"
        ? "volcengine-ark"
        : undefined;
  const vendor = domestic ?? provider;
  const result = await withEnterpriseLedger(async (db) =>
    db.query<{
      input: string;
      output: string;
      cache_read: string;
      cache_write: string;
      starts_at: Date;
    }>(
      `SELECT input::text,output::text,cache_read::text,cache_write::text,starts_at
 FROM torchling_governance.model_cny_rate WHERE org=$1 AND model=$2 AND provider=$3
 AND starts_at<=now() AND ends_at>now() ORDER BY starts_at DESC LIMIT 2`,
      [org, model, vendor],
    ),
  );
  return (
    contractedRate(vendor, model, result.rows) ??
    referenceTokenRate(provider, model, domestic, new Date())
  );
}

function contractedRate(
  vendor: string,
  model: string,
  rows: {
    input: string;
    output: string;
    cache_read: string;
    cache_write: string;
    starts_at: Date | string;
  }[],
): TokenRate | undefined {
  if (rows.length > 1) throw Error("企业人民币费率重叠");
  const row = rows[0];
  if (row) {
    const fields = [row.input, row.output, row.cache_read, row.cache_write] as string[];
    if (
      !fields.every(
        (v) => /^\d+(?:\.\d{1,6})?$/.test(v) && Number.isSafeInteger(Math.round(Number(v) * 1e6)),
      )
    )
      throw Error("企业人民币费率无效");
    return {
      provider: vendor,
      sku: model,
      version: new Date(row.starts_at).toISOString(),
      source: "enterprise",
      input: Number(row.input),
      output: Number(row.output),
      cacheRead: Number(row.cache_read),
      cacheWrite: Number(row.cache_write),
    };
  }
}

// UTC timestamps in usage_records have no timezone. Apply the cutover only
// to unmatched usage. A hold always belongs to its original Beijing month.
const headroom = `WITH cutover AS (
 SELECT enforcement_started_at AT TIME ZONE 'UTC' AS started
 FROM torchling_governance.spend_enforcement WHERE singleton
), unmatched AS (
 SELECT u.provider,u.model,u."createdAt" AT TIME ZONE 'UTC' AS instant,
   u."inputTokens",u."outputTokens",u."cacheReadTokens",u."cacheWriteTokens",
   u."cacheWrite1hTokens",u."reasoningTokens",u."totalTokens",
   CASE WHEN jsonb_typeof(u."pricingSnapshot"->'costCny')='number'
        THEN (u."pricingSnapshot"->>'costCny')::numeric
        WHEN u.currency='usd' AND u.provider=ANY($5::text[]) AND u."costUsd" < 'Infinity'
        THEN ceil(u."costUsd"::numeric * 6800000)/1000000 END AS cost
 FROM public.usage_records u JOIN torchling_governance.usage_record_org a ON a.usage_id=u.id AND a.org=$1
 CROSS JOIN cutover
 WHERE u.billing='organization' AND u.provider<>'scripted'
 AND u."createdAt" >= greatest(($2||'-01')::date - interval '8 hours',cutover.started)
 AND u."createdAt" < ($2||'-01')::date + interval '1 month' - interval '8 hours'
 AND NOT (u."inputTokens" IS NULL AND u."outputTokens" IS NULL
   AND u."cacheReadTokens" IS NULL AND u."cacheWriteTokens" IS NULL
   AND u."costUsd" IS NULL AND u."pricingSnapshot"->'costCny' IS NULL
   AND coalesce(u."totalTokens",0)=0 AND coalesce(u."reasoningTokens",0)=0
   AND coalesce(u."cacheWrite1hTokens",0)=0)
 AND NOT EXISTS (SELECT FROM torchling_governance.org_spend_reservations s WHERE s.org_id=$1 AND s.call_id=u."callId")
), accounted AS (
 SELECT CASE WHEN state='settled' THEN settled_cny ELSE estimated_cny END AS cost
 FROM torchling_governance.org_spend_reservations WHERE org_id=$1 AND billing_month=$2 AND state<>'released'
 UNION ALL SELECT cost FROM unmatched WHERE cost IS NOT NULL
)
SELECT floor(($4::numeric - $3::numeric - coalesce(sum(cost),0))*1000000)::text AS remaining,
  coalesce(min(cost),0)>=0 AND EXISTS(SELECT FROM cutover) AS valid,
  (SELECT jsonb_agg(to_jsonb(u) || jsonb_build_object('rates',(
    SELECT jsonb_agg(r) FROM (
      SELECT input::text,output::text,cache_read::text,cache_write::text,starts_at
      FROM torchling_governance.model_cny_rate
      WHERE org=$1 AND model=u.model AND provider=u.provider
      AND starts_at<=u.instant AND ends_at>u.instant LIMIT 2
    ) r))) FROM unmatched u WHERE u.cost IS NULL) AS fallback
 FROM accounted`;

async function fitsBudget(
  db: PoolClient,
  org: string,
  month: string,
  estimate: string,
  cap: string,
) {
  const {
    rows: [row],
  } = await db.query(headroom, [org, month, estimate, cap, verifiedUsdProviders]);
  if (!row?.valid || !/^[0-9]+$/.test(row.remaining)) return false;
  let remaining = BigInt(row.remaining);
  // Only post-cutover rows without a snapshot, direct USD quote or matching
  // reservation reach this path. Reuse the live tariffs and per-call rounding.
  for (const usage of row.fallback ?? []) {
    const { provider, model, instant, rates } = usage;
    if (!["xiaomi", "deepseek", "zhipu", "dashscope", "volcengine-ark"].includes(provider))
      return false;
    const origin = provider === "dashscope" || provider === "volcengine-ark" ? provider : undefined;
    const rate =
      contractedRate(provider, model, rates ?? []) ??
      referenceTokenRate(provider, model, origin, new Date(instant));
    const micros = rate && tokenMicrosCny(rate, usage);
    if (micros === undefined) return false;
    remaining -= BigInt(micros);
    if (remaining < 0n) return false;
  }
  return true;
}

async function monthlyLimit(db: PoolClient, org: string) {
  const {
    rows: [policy],
  } = await db.query(
    `SELECT month_cap_cny,allow_premium_video,updated_by
 FROM torchling_governance.org_monthly_budgets WHERE org_id=$1 FOR SHARE`,
    [org],
  );
  let cap: string | null | undefined = policy?.month_cap_cny;
  // Online 30 stores the administrator's UI limit separately. Never make a
  // configured limit ineffective by preferring a higher limit in the other table.
  const hasPoolBudget = await db.query(
    "SELECT to_regclass('torchling_governance.enterprise_model_budgets') IS NOT NULL AS present",
  );
  if (hasPoolBudget.rows[0]?.present) {
    const poolLimit = await db.query(
      "SELECT monthly_budget_cny::text AS cap FROM torchling_governance.enterprise_model_budgets WHERE org=$1 FOR SHARE",
      [org],
    );
    const configured: string | undefined = poolLimit.rows[0]?.cap;
    if (configured !== undefined && (cap == null || Number(configured) < Number(cap)))
      cap = configured;
  }
  return { cap, policy };
}

// Capability discovery never spends money. Each real call still takes the
// advisory lock, prices the actual request and reserves the full upper bound.
export async function enterpriseFundsAvailable(org: string, pool?: Pool) {
  if (!org || org !== companyWorkspaceOrg()) return false;
  return withEnterpriseLedger(async (db) => {
    const { cap } = await monthlyLimit(db, org);
    if (cap == null || !(Number(cap) > 0)) return false;
    const month = (
      await db.query(
        "SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai','YYYY-MM') AS month",
      )
    ).rows[0].month;
    return fitsBudget(db, org, month, "0.000001", cap);
  }, pool);
}

export async function reserveEnterpriseSpend(
  call: EnterpriseCall,
  pool?: Pool,
): Promise<EnterpriseHold | undefined> {
  const org = companyWorkspaceOrg();
  if (!org) {
    if (call.premiumActor !== undefined) throw Error("仅企业管理员可启用影视档");
    return;
  }
  const { callId, maxMicrosCny } = call;
  return withEnterpriseLedger(async (db) => {
    // Separate statements: the sum must see the preceding lock holder's commit.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,31))", [org]);
    const { cap: limit, policy } = await monthlyLimit(db, org);
    let cap = limit;
    // An absent cap keeps existing chat and vision online. Paid media needs
    // explicit funding. A configured zero freezes every kind, including probes.
    if (cap == null && (call.kind === "image" || call.kind === "video")) cap = "0";
    if (cap != null && Number(cap) === 0) throw Error("企业月度预算为零");
    if (cap == null && call.probe) return;
    if (call.premiumActor !== undefined) {
      if (
        !policy?.allow_premium_video ||
        !call.premiumActor ||
        !policy.updated_by ||
        call.kind !== "video"
      )
        throw Error("影视档未授权");
      const admin = await db.query(
        `SELECT 1 FROM public.member m JOIN public."user" u ON u.id=m."userId"
 WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('owner','admin') AND u."deactivatedAt" IS NULL`,
        [org, call.premiumActor],
      );
      if (admin.rowCount !== 1) throw Error("仅企业管理员可调用影视档");
    }
    if (maxMicrosCny === undefined) {
      if (cap != null || call.premiumActor !== undefined) throw Error("缺少企业调用费用上限");
      return;
    }
    const estimate = amount(maxMicrosCny);
    const month = (
      await db.query(
        "SELECT to_char(clock_timestamp() AT TIME ZONE 'Asia/Shanghai','YYYY-MM') AS month",
      )
    ).rows[0].month as string;
    if (cap != null && !(await fitsBudget(db, org, month, estimate, cap)))
      throw Error("企业月度预算不足或有未定价用量");
    await db.query(
      `INSERT INTO torchling_governance.org_spend_reservations
 (org_id,call_id,billing_month,estimated_cny,state,kind) VALUES ($1,$2,$3,$4,'reserved',$5)`,
      [org, callId, month, estimate, call.kind],
    );
    return { org, callId, month };
  }, pool);
}

/** Persist uncertainty BEFORE dispatch. A dead worker must never release an in-flight charge. */
export async function updateEnterpriseSpend(
  hold: EnterpriseHold,
  state: "reconciling" | "released" | "settled",
  microsCny?: number,
  pool?: Pool,
) {
  if (hold.org !== companyWorkspaceOrg()) throw Error("企业预留范围不匹配");
  const cost = state === "settled" ? amount(microsCny ?? NaN) : null;
  await withEnterpriseLedger(async (db) => {
    const args = [hold.org, hold.callId, hold.month, state, cost];
    const changed = await db.query(
      `UPDATE torchling_governance.org_spend_reservations
 SET state=$4, settled_cny=$5, updated_at=clock_timestamp()
 WHERE org_id=$1 AND call_id=$2 AND billing_month=$3 AND (state='reserved' OR (state='reconciling' AND $4<>'reconciling'))`,
      args,
    );
    if (changed.rowCount === 1) return;
    const same = await db.query(
      `SELECT 1 FROM torchling_governance.org_spend_reservations
 WHERE org_id=$1 AND call_id=$2 AND billing_month=$3 AND state=$4 AND settled_cny IS NOT DISTINCT FROM $5::numeric`,
      args,
    );
    if (same.rowCount !== 1 || state === "reconciling") throw Error("企业费用状态冲突");
  }, pool);
}

export async function beginEnterpriseCall(call: EnterpriseCall) {
  const hold = await reserveEnterpriseSpend(call);
  if (hold) await updateEnterpriseSpend(hold, "reconciling");
  return hold;
}

export async function existingEnterpriseHold(callId: string) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  return withEnterpriseLedger(async (db) => {
    const {
      rows: [row],
    } = await db.query(
      "SELECT billing_month FROM torchling_governance.org_spend_reservations WHERE org_id=$1 AND call_id=$2 AND state IN ('reconciling','settled')",
      [org, callId],
    );
    if (!row) throw Error("企业媒体预留不存在");
    return { callId, org, month: row.billing_month as string };
  });
}
