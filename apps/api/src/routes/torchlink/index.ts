import type { Pool, PoolClient, PrismaClient } from "@rakazo/db";
import { enqueueBotTorchLinkLifecycleOnClient, runAsTenant } from "@rakazo/db";
import type { Context, Hono } from "hono";
import { notifyLiveMeetingRevocation } from "../../../../../packages/db/src/live-meetings/revocation-listener.js";
import type { requestSessions } from "../../auth/request-session.js";
import type { Scope } from "./assertion.js";
import { configuration, issueAssertion } from "./assertion.js";
import { attachmentPreview } from "./attachment-preview.js";
import { handleInternalForwardToBot } from "./internal-forward.js";

type Sessions = Pick<ReturnType<typeof requestSessions>, "readSession" | "requestSession">;
const prefix = "/api/v1/torchlink/";
const probe = "/api/v1/torchling/torchlink/status";

async function authorize(
  request: Request,
  sessions: Sessions,
  pool: Pool | undefined,
  org?: string | null,
): Promise<(Scope & { sessionId: string }) | 401 | 403> {
  const cookie = request.headers.get("cookie");
  if (!cookie) return 401;
  // Only the browser cookie can identify this caller, never the native bearer plugin.
  const requested = request.headers.get("x-rakazo-space-id");
  const browser = new Request(request.url, {
    headers: { cookie, ...(requested !== null ? { "x-rakazo-space-id": requested } : {}) },
  });
  const session = await sessions.requestSession(browser, true);
  if (!session?.sessionId || !session.actor.userId)
    return (await sessions.readSession(browser, true))?.user ? 403 : 401;
  const { userId, spaceId } = session.actor;
  if (!pool || !org || !spaceId || (requested !== null && requested !== spaceId)) return 403;
  const { rows } = await runAsTenant(session.actor, () =>
    pool.query<Pick<Scope, "role"> & { email: string | null }>(
      `SELECT m.role, u.email FROM public.session ss
    JOIN public."user" u ON u.id=ss."userId" AND u."deactivatedAt" IS NULL
    JOIN public.member m ON m."userId"=u.id AND m."organizationId"=$1
    JOIN public.spaces s ON s.id=$3 AND s."organizationId"=m."organizationId"
    JOIN torchling_governance.visible_workspaces($1,$2) v ON v.id=s.id
    WHERE ss.id=$4 AND ss."userId"=$2 AND ss."expiresAt">now()
    AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=$1)
    AND m.role IN ('owner','admin','member') AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    AND current_setting('app.user_id',true)=$2 AND current_setting('app.space_id',true)=$3
    AND current_setting('app.rls_bypass',true)='off'`,
      [org, userId, spaceId, session.sessionId],
    ),
  );
  if (rows.length !== 1 || !rows[0]) return 403;
  return {
    userId,
    spaceId,
    org,
    role: rows[0].role,
    email: rows[0].email ?? undefined,
    sessionId: session.sessionId,
  };
}

// Check the original request target before WHATWG dot-segment normalization when available.
export function validTarget(target: string) {
  const path = target.split("?", 1)[0];
  if (!path?.startsWith(prefix)) return false;
  try {
    return path
      .slice(prefix.length)
      .split("/")
      .every((part) => {
        const value = decodeURIComponent(part);
        return (
          !!value && value !== "." && !value.includes("..") && /^[\p{L}\p{N}_.:~-]+$/u.test(value)
        );
      });
  } catch {
    return false;
  }
}

type Authorized = Scope & { sessionId: string };
export async function resolveAuthoritativeBotSpace(
  pool: Pool,
  scope: Authorized,
  botId: string,
  forWrite: boolean,
) {
  const { org, spaceId, sessionId, role } = scope;
  return runAsTenant(scope, async () => {
    const local = await pool.query<{ space: string }>(
      `select b."spaceId" as space from public.bots b
     where b.id=$1 and b."spaceId"=$2`,
      [botId, spaceId],
    );
    if (local.rows[0]) return { space: spaceId, archiveOnly: false, requireRevoking: forWrite };
    if (role === "member") return null;
    // org_services is intentionally not executable by rakazo_app. org_studio's
    // public detail branch checks org_services(org,userId) under gov_employee.
    // The catalogue is the only source of the native Space, even for retirement.
    const { rows } = await pool.query<{ space: string; visible: boolean }>(
      `
     select c.space, (detail->>'kind'='public' and detail->>'id'=c.bot and detail->>'space'=c.catalog) is true as visible
     from torchling_governance.public_bot_catalog c
     cross join lateral torchling_governance.org_studio($1,$3,jsonb_build_object('action','detail','bot',c.bot)) detail
     where c.org=$1 and c.bot=$2 and current_setting('app.space_id',true)=$4`,
      [org, botId, sessionId, spaceId],
    );
    const row = rows[0];
    if (rows.length !== 1 || !row) return null;
    return {
      space: row.space,
      archiveOnly: !row.visible,
      requireRevoking: forWrite,
    };
  });
}

async function bindingTransaction<T>(
  pool: Pool,
  scope: Scope,
  work: (tx: PoolClient) => Promise<T>,
) {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    await tx.query("SET LOCAL ROLE rakazo_app");
    await tx.query(
      `SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),
     set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)`,
      [scope.org, scope.spaceId, scope.userId],
    );
    const result = await work(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    tx.release(discard);
  }
}

async function binding(tx: PoolClient, scope: Scope, botId: string) {
  const { rows } = await tx.query<{
    archived: boolean;
    syncState: string | null;
    hasCertificate: boolean;
    action: string | null;
    status: string | null;
    errorCode: string | null;
    version: number | null;
  }>(
    `select b."archivedAt" is not null as archived, l.sync_state as "syncState",l.version,
    l.certificate_fingerprint is not null and l.certificate_serial is not null as "hasCertificate",
    q.action,q.status,case when q.last_error_code ~ '^[A-Z0-9_]{1,64}$' then q.last_error_code end as "errorCode"
    from public.bots b join public.spaces s on s.id=b."spaceId" and s."organizationId"=$1
    left join torchling_governance.a_bot_torchlink_bindings l
      on l.org_id=$1 and l.space_id=$2 and l.host_bot_id=b.id
    left join lateral (select action,status,last_error_code from torchling_governance.a_bot_external_outbox
      where org_id=$1 and space_id=$2 and host_bot_id=b.id
      order by (status='dead_letter' and l.sync_state='dead_letter') desc,seq desc limit 1) q on true
    where b.id=$3 and b."spaceId"=$2 and s."pausedAt" is null and s."deletingAt" is null
      and (b."archivedAt" is null or l.binding_id is not null)`,
    [scope.org, scope.spaceId, botId],
  );
  return rows[0];
}

export function mountTorchLink(
  app: Hono,
  sessions: Sessions,
  pool: Pool | undefined,
  org: string | null | undefined,
  origin: string,
  prisma?: PrismaClient,
) {
  async function mailbox(c: Context, write: boolean) {
    c.header("Cache-Control", "private, no-store");
    const req = c.req.raw;
    const from = req.headers.get("origin");
    if ((write || from !== null) && from !== new URL(origin).origin)
      return c.json({ error: "INVALID_ORIGIN" }, 403);
    if (
      write &&
      req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    )
      return c.json({ error: "JSON_REQUIRED" }, 415);
    const scope = await authorize(req, sessions, pool, org);
    if (scope === 401) return c.json({ error: "UNAUTHORIZED" }, 401);
    if (scope === 403 || !pool) return c.json({ error: "FORBIDDEN" }, 403);
    const canManage = scope.role === "owner" || scope.role === "admin";
    if (write && !canManage) return c.json({ error: "MANAGER_REQUIRED" }, 403);
    const config = configuration();
    const configured = typeof config !== "string" && config.signingKey.alg === "EdDSA";
    if (write && !configured) return c.json({ error: "TORCHLINK_NOT_CONFIGURED" }, 503);
    const botId = c.req.param("botId");
    if (!botId || botId.length > 128 || /[\s/\\]/.test(botId)) return c.notFound();
    const target = await resolveAuthoritativeBotSpace(pool, scope, botId, write);
    if (!target) return c.notFound();
    const resolved = { ...scope, spaceId: target.space };
    try {
      const data = await bindingTransaction(pool, resolved, async (tx) => {
        const state = await binding(tx, resolved, botId);
        if (
          !state ||
          (target.archiveOnly && !state.archived) ||
          (target.requireRevoking && state.archived && state.syncState !== "revoking")
        )
          return null;
        if (!write) return { ...state, configured, canManage };
        const result = await enqueueBotTorchLinkLifecycleOnClient(tx, {
          action: "ensure_or_retry",
          orgId: scope.org,
          userId: scope.userId,
          actorRole: scope.role,
          spaceId: target.space,
          botId,
        });
        await notifyLiveMeetingRevocation(tx, {
          orgId: scope.org,
          spaceId: target.space,
          botId,
          reason: "mailbox",
        });
        return result;
      });
      return data ? c.json(data) : c.notFound();
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === "MANAGER_REQUIRED") return c.json({ error: "MANAGER_REQUIRED" }, 403);
        if (error.message === "BOT_NOT_FOUND") return c.notFound();
        if (error.message === "REDRIVE_UNAVAILABLE")
          return c.json({ error: "REDRIVE_UNAVAILABLE" }, 503);
      }
      throw error;
    }
  }
  const bots = "/api/v1/torchling/torchlink/bots/:botId";
  app.get(bots + "/binding", (c) => mailbox(c, false));
  app.post(bots + "/provision", (c) => mailbox(c, true));
  const preview = "/api/v1/torchling/torchlink/attachment-preview";
  app.on("GET", [preview, `${preview}/content`], async (c) => {
    const req = c.req.raw;
    c.header("Cache-Control", "private, no-store");
    const from = req.headers.get("origin");
    if (!req.headers.get("x-rakazo-space-id") || (from !== null && from !== new URL(origin).origin))
      return c.body(null, 403);
    const scope = await authorize(req, sessions, pool, org);
    if (typeof scope === "number") return c.body(null, scope);
    return attachmentPreview(req, scope, c.req.path === `${preview}/content`, async () => {
      const live = await authorize(req, sessions, pool, org);
      return (
        typeof live !== "number" &&
        live.userId === scope.userId &&
        live.sessionId === scope.sessionId &&
        live.spaceId === scope.spaceId &&
        live.role === scope.role
      );
    });
  });
  app.on(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"], [probe, prefix + "*"], async (c) => {
    c.header("Cache-Control", "private, no-store");
    const req = c.req.raw;
    const scope = await authorize(req, sessions, pool, org);
    if (scope === 401) return c.json({ error: "UNAUTHORIZED" }, 401);
    if (scope === 403) return c.json({ error: "FORBIDDEN" }, 403);
    const from = req.headers.get("origin");
    const read = req.method === "GET" || req.method === "HEAD";
    if ((from !== null || !read) && from !== new URL(origin).origin)
      return c.json({ error: "INVALID_ORIGIN" }, 403);
    const config = configuration();
    if (c.req.path === probe) {
      if (!read) return c.notFound();
      const status =
        typeof config === "string"
          ? { configured: false, mode: "unconfigured", reason: config }
          : { configured: true, mode: "connected" };
      return c.json({ ...status, authMode: "host_assertion" });
    }
    if (typeof config === "string")
      return c.json(
        { error: "TORCHLINK_NOT_CONFIGURED", message: "炬联外部通信服务尚未配置" },
        503,
      );
    const url = new URL(req.url);
    const raw = (c.env as { incoming?: { url?: string } } | undefined)?.incoming?.url;
    if (!validTarget(url.pathname) || (raw !== undefined && !validTarget(raw)))
      return c.json({ error: "INVALID_PATH" }, 400);
    // Only the native schedule routes may attest an event or disclose its delivery record.
    const subpath = decodeURIComponent(url.pathname.slice(prefix.length));
    if (/^calendar\/invitations(?:\/|$)/i.test(subpath))
      return c.json({ error: "USE_NATIVE_SCHEDULE" }, 403);
    // Internal Bot forwarding decouples same-enterprise/same-space Bots from external mail domains.
    if (req.method === "POST" && subpath === "mail/actions/internal-forward" && pool) {
      const result = await handleInternalForwardToBot({
        req,
        scope,
        pool,
        prisma,
      });
      c.header("Access-Control-Expose-Headers", "X-CSRF-Token");
      const outgoing = new Headers({
        "Cache-Control": "private, no-store",
        "Access-Control-Expose-Headers": "X-CSRF-Token",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "content-type": "application/json; charset=utf-8",
      });
      const csrf = result.headers?.get("x-csrf-token");
      if (csrf) outgoing.set("x-csrf-token", csrf);
      return new Response(JSON.stringify(result.body), {
        status: result.status,
        headers: outgoing,
      });
    }
    const upstream = config.base;
    upstream.pathname += "/" + url.pathname.slice(prefix.length);
    upstream.search = url.search;
    const headers = new Headers();
    for (const name of ["accept", "content-type", "x-csrf-token", "idempotency-key"]) {
      const value = req.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    headers.set("X-TorchLink-Host-Assertion", issueAssertion(config, scope));
    const signal = AbortSignal.any([req.signal, AbortSignal.timeout(15000)]);
    try {
      const response = await fetch(upstream, {
        method: req.method,
        headers,
        redirect: "error",
        signal,
        body: read || !req.body ? undefined : await req.arrayBuffer(),
      });
      // Hono merges headers already set by the application-wide CORS middleware
      // over those on a returned Response. Set this on the context as well.
      c.header("Access-Control-Expose-Headers", "X-CSRF-Token");
      const outgoing = new Headers({
        "Cache-Control": "private, no-store",
        "Access-Control-Expose-Headers": "X-CSRF-Token",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
      });
      for (const name of ["content-type", "x-csrf-token"]) {
        const value = response.headers.get(name);
        if (value !== null) outgoing.set(name, value);
      }
      const body = req.method === "HEAD" || !response.body ? null : response.body;
      return new Response(body, { status: response.status, headers: outgoing });
    } catch {
      return signal.aborted
        ? c.json({ error: "TORCHLINK_UPSTREAM_TIMEOUT" }, 504)
        : c.json({ error: "TORCHLINK_UPSTREAM_UNAVAILABLE" }, 502);
    }
  });
}
