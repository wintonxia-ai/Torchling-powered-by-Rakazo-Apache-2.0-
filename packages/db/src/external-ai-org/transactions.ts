import { createHash } from "node:crypto";
import type {
  ExternalClaims,
  ExternalClient,
  ExternalScope,
} from "@rakazo/contracts/external-ai-org";
import { ExternalError, externalScope, publicNotice } from "@rakazo/contracts/external-ai-org";
import type { PoolClient } from "pg";
import { Pool } from "pg";

export function gatewayPool(connectionString: string) {
  const pool = new Pool({
    connectionString,
    max: 12,
    connectionTimeoutMillis: 4000,
    query_timeout: 8000,
    application_name: "external-public",
  });
  pool.on("error", () => undefined);
  return pool;
}
export const tuple = (s: ExternalScope) => [s.orgId, s.clientId, s.extTenantId, s.extUserId];
export const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export async function scoped<T>(
  pool: Pool,
  scope: ExternalScope,
  fn: (db: PoolClient) => Promise<T>,
) {
  const args = tuple(externalScope.parse(scope));
  const db = await pool.connect();
  let broken = false;
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL ROLE rakazo_external_public_gateway");
    await db.query("SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp");
    const ok = await db.query(
      `SELECT set_config('app.org_id',$1,true), set_config('app.ext_client_id',$2,true),
 set_config('app.ext_tenant_id',$3,true),set_config('app.ext_user_id',$4,true),set_config('app.rls_bypass','off',true)
 FROM pg_roles WHERE rolname=session_user AND NOT rolsuper AND NOT rolbypassrls AND NOT rolinherit
 AND NOT pg_has_role(session_user,'rakazo_app','MEMBER') AND current_user='rakazo_external_public_gateway'`,
      args,
    );
    if (!ok.rowCount) throw new ExternalError(503, "SERVICE_OFFLINE");
    const result = await fn(db);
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
}

type Usage = {
  seen?: Record<string, number>;
  requests?: { user: string; at: number }[];
  holds?: Record<string, { until: number; date: string }>;
  date?: string;
  day?: number;
  month?: number;
};
export async function loadClient(db: PoolClient, lock = false) {
  const row = (
    await db.query<
      ExternalClient & { runtime: Usage }
    >(`SELECT client_id AS "clientId",key_id AS "keyId",ed25519_public_key AS "publicKey",
 status,version,workflow_edition AS edition,nodes,tools,canary_percent AS "canaryPercent",
 daily_budget_micros::float8 AS "dailyBudgetMicros",monthly_budget_micros::float8 AS "monthlyBudgetMicros",
 per_user_rpm AS "perUserRpm",concurrency_limit AS concurrency,allowed_media_hosts AS "allowedMediaHosts",
 allowed_tool_hosts AS "allowedToolHosts",offline_notice AS "offlineNotice",retention_days AS "retentionDays",runtime
 FROM a_external_service_clients WHERE org_id=current_setting('app.org_id') AND client_id=current_setting('app.ext_client_id')
 ${lock ? "FOR UPDATE" : ""}`)
  ).rows[0];
  if (!row) throw new ExternalError(401, "INVALID_TOKEN");
  return row;
}
async function save(db: PoolClient, runtime: Usage) {
  await db.query(
    "UPDATE a_external_service_clients SET runtime=$1 WHERE org_id=current_setting('app.org_id') AND client_id=current_setting('app.ext_client_id')",
    [runtime],
  );
}
export async function watermark(db: PoolClient, inFlight = false) {
  return Number(
    (
      await db.query(
        inFlight
          ? "SELECT min_stream_epoch AS min_acl_epoch FROM a_external_acl_watermarks"
          : "SELECT min_acl_epoch FROM a_external_acl_watermarks",
      )
    ).rows[0]?.min_acl_epoch ?? 1,
  );
}
function usageAt(runtime: Usage, date: string) {
  return {
    day: runtime.date === date ? (runtime.day ?? 0) : 0,
    month: runtime.date?.slice(0, 7) === date.slice(0, 7) ? (runtime.month ?? 0) : 0,
  };
}

export async function authenticateClient(
  pool: Pool,
  s: ExternalScope,
  jwt: ExternalClaims,
  verify: (client: ExternalClient) => void,
  price = 1,
) {
  return scoped(pool, s, async (db) => {
    const { runtime, ...client } = await loadClient(db, true);
    verify(client);
    if (jwt.acl_epoch < (await watermark(db))) throw new ExternalError(401, "ACL_EPOCH_STALE");
    const now = Date.now() / 1000;
    const seen = Object.fromEntries(
      Object.entries(runtime.seen ?? {}).filter(([, until]) => until >= now),
    );
    const key = hash([jwt.iss, jwt.jti.toLowerCase()]);
    if (seen[key]) throw new ExternalError(401, "REPLAY_DETECTED");
    seen[key] = jwt.exp + 11;
    await save(db, { ...runtime, seen });
    const usage = usageAt(runtime, new Date().toISOString().slice(0, 10));
    return {
      ...client,
      quotaExhausted:
        usage.day + price > client.dailyBudgetMicros ||
        usage.month + price > client.monthlyBudgetMicros,
    };
  });
}
export type Access = { scope: ExternalScope; claims: ExternalClaims; client: ExternalClient };
export function online({ client, scope }: Access) {
  if (client.status !== "published")
    throw new ExternalError(503, "SERVICE_OFFLINE", publicNotice(client.offlineNotice));
  if (client.quotaExhausted)
    throw new ExternalError(503, "SERVICE_OFFLINE", publicNotice(undefined, "quota_exhausted"));
  if (
    !client.edition ||
    Number.parseInt(hash(tuple(scope)).slice(0, 8), 16) % 100 >= client.canaryPercent
  )
    throw new ExternalError(503, "SERVICE_OFFLINE");
}
export async function recheck(db: PoolClient, a: Access, inFlight = false) {
  const current = await loadClient(db, true);
  online({ ...a, client: current });
  if (current.version !== a.client.version) throw new ExternalError(503, "SERVICE_OFFLINE");
  if (a.claims.acl_epoch < (await watermark(db, inFlight)))
    throw new ExternalError(401, "ACL_EPOCH_STALE");
  return current;
}
export async function revokeEpoch(
  pool: Pool,
  s: ExternalScope,
  epoch: number,
  terminateActiveStreams: boolean,
) {
  return scoped(pool, s, async (db) => {
    await loadClient(db, true);
    const { rows } = await db.query(
      `INSERT INTO a_external_acl_watermarks AS w(org_id,client_id,ext_tenant_id,ext_user_id,min_acl_epoch,min_stream_epoch)
 VALUES($1,$2,$3,$4,$5,CASE WHEN $6 THEN $5::bigint ELSE 1::bigint END) ON CONFLICT(org_id,client_id,ext_tenant_id,ext_user_id)
 DO UPDATE SET min_acl_epoch=GREATEST(w.min_acl_epoch,excluded.min_acl_epoch),
 min_stream_epoch=CASE WHEN $6 THEN GREATEST(w.min_acl_epoch,excluded.min_acl_epoch) ELSE w.min_stream_epoch END
 RETURNING min_acl_epoch`,
      [...tuple(s), epoch, terminateActiveStreams],
    );
    const event = { subject: hash(tuple(s)), epoch: Number(rows[0].min_acl_epoch) };
    if (terminateActiveStreams)
      await db.query("SELECT pg_notify('a_ext_acl_revoked',$1)", [JSON.stringify(event)]);
    return event;
  });
}

// Reserve the entire configured flat turn price before external I/O. A lease
// expires after the hard turn deadline even if an API instance disappears.
export async function admit(pool: Pool, a: Access, requestId: string, price: number) {
  return scoped(pool, a.scope, async (db) => {
    const c = await recheck(db, a),
      r = c.runtime,
      now = Date.now(),
      date = new Date(now).toISOString().slice(0, 10);
    const user = hash(tuple(a.scope));
    const requests = (r.requests ?? []).filter((q) => now - q.at < 60000);
    const holds = Object.fromEntries(
      Object.entries(r.holds ?? {}).filter(([, hold]) => hold.until > now),
    );
    const usage = usageAt(r, date);
    const day = usage.day + price,
      month = usage.month + price;
    if (day > c.dailyBudgetMicros || month > c.monthlyBudgetMicros)
      throw new ExternalError(503, "SERVICE_OFFLINE", publicNotice(undefined, "quota_exhausted"));
    if (
      !Number.isSafeInteger(price) ||
      price < 1 ||
      requests.filter((q) => q.user === user).length >= c.perUserRpm ||
      Object.keys(holds).length >= c.concurrency
    )
      throw new ExternalError(429, "RATE_LIMITED");
    requests.push({ user, at: now });
    holds[requestId] = { until: now + 60000, date };
    await save(db, { ...r, date, day, month, requests, holds });
  });
}
export async function release(pool: Pool, a: Access, id: string, refund: number) {
  await scoped(pool, a.scope, async (db) => {
    const { runtime: r } = await loadClient(db, true);
    if (!r.holds?.[id]) return;
    const date = r.holds[id].date;
    delete r.holds[id];
    if (r.date === date) r.day = Math.max(0, (r.day ?? 0) - refund);
    if (r.date?.slice(0, 7) === date.slice(0, 7)) r.month = Math.max(0, (r.month ?? 0) - refund);
    await save(db, r);
  });
}
