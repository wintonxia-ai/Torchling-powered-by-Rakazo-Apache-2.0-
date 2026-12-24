import { randomUUID } from "node:crypto";
import type { DocumentPermission } from "@rakazo/contracts/doc-engine";
import type { PoolClient } from "pg";
import { Pool } from "pg";
import { Prisma } from "../database/client.js";
export type DocTx = PoolClient;
type Raw = Pick<Prisma.TransactionClient, "$queryRaw" | "$executeRaw">;
export type DocActor = {
  org: string;
  userId: string;
  memberId: string;
  sessionId: string;
  botId?: string | null;
  conversationId?: string | null;
  actorType: "human" | "bot";
  workId?: string;
  attemptId?: string;
  runId?: string;
  recalled?: () => boolean;
};
export class DocError extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 403 | 404 | 409 | 413 | 415 | 503 = 403,
    readonly details?: unknown,
  ) {
    super(code);
  }
}
export function requireDoc(
  ok: unknown,
  code = "DOC_ACCESS_REVOKED",
  status: DocError["status"] = 403,
): asserts ok {
  if (!ok) throw new DocError(code, status);
}
export function docPool(url = process.env.DOC_ENGINE_DATABASE_URL) {
  requireDoc(
    url && decodeURIComponent(new URL(url).username) === "rakazo_doc_engine",
    "DOC_ENGINE_UNAVAILABLE",
    503,
  );
  return new Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
}
export type ScopeKind =
  | "user_all"
  | "role_subject"
  | "space"
  | "group"
  | "project"
  | "file_space"
  | "customer"
  | "ref_target";
export type Fence = [ScopeKind, string];
function ordered(keys: Fence[]) {
  const seen = new Map<string, Fence>();
  for (const [kind, key] of keys) {
    requireDoc(
      key && key === key.trim() && key.length <= (kind === "ref_target" ? 200 : 160),
      "BAD_SCOPE",
      400,
    );
    seen.set(`${kind}:${key}`, [kind, key]);
  }
  return Array.from(seen.keys())
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
    .map((k) => seen.get(k) as Fence);
}
type Source = Raw | Pick<PoolClient, "query">;
export async function fenceSource(
  tx: Source,
  org: string,
  keys: Fence[],
  actor: string,
  reason = "source_revoked",
) {
  const scopes = ordered(keys);
  if ("query" in tx) {
    const prev = (
      await tx.query(
        "select current_setting('app.org_id',true) as org,current_setting('app.rls_bypass',true) as bypass",
      )
    ).rows[0];
    await tx.query(
      "select set_config('app.org_id',$1,true),set_config('app.rls_bypass','off',true)",
      [org],
    );
    for (const [kind, key] of scopes) {
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
        `doc-fence:${org}:${kind}:${key}`,
      ]);
      await tx.query(
        `insert into torchling_governance.a_doc_revocation_fences as f(org,scope_kind,scope_key,reason,actor_id) values($1,$2,$3,$4,$5)
 on conflict(org,scope_kind,scope_key) do update set fence_seq=f.fence_seq+1,fenced_at=clock_timestamp(),reason=excluded.reason,actor_id=excluded.actor_id`,
        [org, kind, key, reason, actor],
      );
    }
    await tx.query("select pg_notify('doc_fence_changed','')");
    await tx.query("select set_config('app.org_id',$1,true),set_config('app.rls_bypass',$2,true)", [
      prev.org ?? "",
      prev.bypass ?? "off",
    ]);
    return;
  }
  const [prev] = await tx.$queryRaw<
    { org: string | null; bypass: string | null }[]
  >`select current_setting('app.org_id',true) as org,current_setting('app.rls_bypass',true) as bypass`;
  await tx.$executeRaw`select set_config('app.org_id',${org},true),set_config('app.rls_bypass','off',true)`;
  for (const [kind, key] of scopes) {
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`doc-fence:${org}:${kind}:${key}`},0))`;
    await tx.$executeRaw`insert into torchling_governance.a_doc_revocation_fences as f(org,scope_kind,scope_key,reason,actor_id) values(${org},${kind},${key},${reason},${actor})
 on conflict(org,scope_kind,scope_key) do update set fence_seq=f.fence_seq+1,fenced_at=clock_timestamp(),reason=excluded.reason,actor_id=excluded.actor_id`;
  }
  await tx.$executeRaw`select pg_notify('doc_fence_changed','')`;
  await tx.$executeRaw`select set_config('app.org_id',${prev?.org ?? ""},true),set_config('app.rls_bypass',${prev?.bypass ?? "off"},true)`;
}
export async function lockDocMembers(tx: Raw, user: string, org?: string) {
  const rows = await tx.$queryRaw<
    { id: string; org: string }[]
  >`select id,"organizationId" as org from public.member where "userId"=${user} ${org ? Prisma.sql`and "organizationId"=${org}` : Prisma.empty} order by "organizationId" collate "C",id collate "C"`;
  for (const m of rows)
    await tx.$executeRaw`select pg_advisory_xact_lock(hashtextextended(${`doc-member:${m.org}:${m.id}`},0))`;
  return rows;
}
export async function fenceSpace(tx: Raw, org: string, space: string, user: string) {
  await fenceSource(
    tx,
    org,
    [
      ["space", space],
      ["role_subject", user],
    ],
    user,
    "space_membership",
  );
}
export async function engineTx<T>(pool: Pool, org: string, work: (tx: DocTx) => Promise<T>) {
  const tx = await pool.connect();
  let broken = false;
  try {
    await tx.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await tx.query(
      "SET LOCAL app.rls_bypass='off'; SET LOCAL lock_timeout='5s'; SET LOCAL search_path=pg_catalog,torchling_governance,pg_temp",
    );
    const row = (
      await tx.query(
        "select current_user as role,session_user as login,set_config('app.org_id',$1,true)",
        [org],
      )
    ).rows[0];
    requireDoc(
      org && row.role === "rakazo_doc_engine" && row.login === row.role,
      "ENGINE_ROLE_REQUIRED",
    );
    const result = await work(tx);
    await tx.query("COMMIT");
    return result;
  } catch (e) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      broken = true;
    }
    throw e;
  } finally {
    tx.release(broken);
  }
}
export async function memberContext(tx: DocTx, a: DocActor) {
  requireDoc(
    a.org && a.sessionId && a.userId && a.memberId && (a.actorType === "human" || a.botId),
  );
  await tx.query(
    `select set_config('app.user_id',$1,true),set_config('app.member_id',$2,true),set_config('app.session_id',$3,true),set_config('app.conversation_id',$4,true),set_config('app.bot_id',$5,true)`,
    [a.userId, a.memberId, a.sessionId, a.conversationId ?? "", a.botId ?? ""],
  );
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [
    `doc-member:${a.org}:${a.memberId}`,
  ]);
  // A personal sign-in can have no active organization. The server's org and the
  // exact membership still bind that session, just as in doc_engine_ext_session_limit.
  const ok = await tx.query(
    `select 1 from public.member m join public."user" u on u.id=m."userId" join public.session s on s."userId"=u.id
 and (s."activeOrganizationId" is null or s."activeOrganizationId"=m."organizationId")
 where m.id=$1 and m."organizationId"=$2 and m."userId"=$3 and m.role in ('owner','member','admin') and u."deactivatedAt" is null and s.id=$4 and s."expiresAt">clock_timestamp() at time zone 'UTC'`,
    [a.memberId, a.org, a.userId, a.sessionId],
  );
  requireDoc(ok.rowCount);
}
export type Scope = {
  space_id?: string | null;
  source_project_id?: string | null;
  source_group_id?: string | null;
  customer_id?: string | null;
  source_file_space_id?: string | null;
};
export type Asset = Scope & {
  id: string;
  org: string;
  namespace: string;
  file_name: string;
  detected_mime: string;
  size_bytes: string;
  sha256: string;
  ext: string;
  current_revision_id: string;
  current_revision_no: number;
  current_etag: string;
  owner_kind: string;
  owner_object_id: string;
  source_kind: string;
  legacy_ref?: string | null;
  created_member_id: string | null;
  created_by: string;
  bot_id: string | null;
  conversation_id: string | null;
  customer_expires_at: Date | null;
};
type Grant = {
  id: string;
  member_id: string;
  subject_user_id: string;
  bot_id: string | null;
  conversation_id: string | null;
  source_layer: string;
  effective_perm: DocumentPermission;
  can_download: boolean;
  can_share: boolean;
  can_promote: boolean;
  can_delete: boolean;
  active: boolean;
  expires_at: Date | null;
};
const columns = {
  user_all: "user_fence_seq",
  role_subject: "role_fence_seq",
  space: "space_fence_seq",
  project: "project_fence_seq",
  group: "group_fence_seq",
  customer: "customer_fence_seq",
  file_space: "file_space_fence_seq",
} as const;
export type Seqs = Record<(typeof columns)[keyof typeof columns], string>;
export async function lockFences(tx: DocTx, a: DocActor, s: Scope, sync = false) {
  const keys: Fence[] = [
    ["user_all", a.userId],
    ["role_subject", a.userId],
  ];
  if (s.space_id) keys.push(["space", s.space_id]);
  if (s.source_project_id) keys.push(["project", s.source_project_id]);
  if (s.source_group_id) keys.push(["group", s.source_group_id]);
  if (s.customer_id) keys.push(["customer", s.customer_id]);
  if (s.source_file_space_id) keys.push(["file_space", s.source_file_space_id]);
  const seqs: Seqs = {
    user_fence_seq: "0",
    role_fence_seq: "0",
    space_fence_seq: "0",
    project_fence_seq: "0",
    group_fence_seq: "0",
    customer_fence_seq: "0",
    file_space_fence_seq: "0",
  };
  for (const [kind, key] of ordered(keys)) {
    if (kind === "ref_target") continue;
    await tx.query(
      sync
        ? "select pg_advisory_xact_lock(hashtextextended($1,0))"
        : "select pg_advisory_xact_lock_shared(hashtextextended($1,0))",
      [`doc-fence:${a.org}:${kind}:${key}`],
    );
    const params = [a.org, kind, key];
    if (sync)
      await tx.query(
        "insert into a_doc_revocation_fences(org,scope_kind,scope_key,reason,actor_id) values($1,$2,$3,'init',$4) on conflict do nothing",
        [...params, a.userId],
      );
    const seq = (
      await tx.query(
        "select fence_seq from a_doc_revocation_fences where org=$1 and scope_kind=$2 and scope_key=$3 for share",
        params,
      )
    ).rows[0]?.fence_seq;
    requireDoc(seq, "SOURCE_FENCE_STALE");
    seqs[columns[kind]] = seq;
  }
  return seqs;
}
export const rank = { read: 1, comment: 2, edit: 3 };
export type Projection = {
  layer: string;
  perm: DocumentPermission;
  download?: boolean;
  share?: boolean;
  promote?: boolean;
  delete?: boolean;
  expiresAt?: Date | null;
};
export async function writeGrant(tx: DocTx, a: DocActor, id: string, g: Projection, f: Seqs) {
  await tx.query(
    `insert into a_doc_access_grants as old(id,org,doc_id,subject_user_id,member_id,bot_id,conversation_id,source_layer,effective_perm,can_download,can_share,can_delete,can_promote,synced_by,
 user_fence_seq,role_fence_seq,space_fence_seq,project_fence_seq,group_fence_seq,customer_fence_seq,file_space_fence_seq,expires_at)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$4,$14,$15,$16,$17,$18,$19,$20,$21)
 on conflict(org,doc_id,subject_user_id,member_id,source_layer,coalesce(conversation_id,''),coalesce(bot_id,'')) do update set
 effective_perm=excluded.effective_perm,can_download=excluded.can_download,can_share=excluded.can_share,can_delete=excluded.can_delete,can_promote=excluded.can_promote,
 ${Object.values(columns)
   .map((k) => `${k}=greatest(old.${k},excluded.${k})`)
   .join(",")},
 expires_at=excluded.expires_at,revoked_at=null,revoke_reason=null,updated_at=clock_timestamp()`,
    [
      randomUUID(),
      a.org,
      id,
      a.userId,
      a.memberId,
      a.botId,
      a.conversationId,
      g.layer,
      g.perm,
      g.download ?? true,
      !!g.share,
      !!g.delete,
      !!g.promote,
      f.user_fence_seq,
      f.role_fence_seq,
      f.space_fence_seq,
      f.project_fence_seq,
      f.group_fence_seq,
      f.customer_fence_seq,
      f.file_space_fence_seq,
      g.expiresAt,
    ],
  );
}
export async function docLock(tx: DocTx, org: string, id: string) {
  await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`doc:${org}:${id}`]);
}
export async function verifySpace(tx: DocTx, a: DocActor, s: Scope) {
  if (s.space_id)
    requireDoc(
      (
        await tx.query(
          `select 1 from public.spaces s join public.space_members sm on sm."spaceId"=s.id and sm."organizationId"=s."organizationId"
 where s.id=$1 and s."organizationId"=$2 and sm."userId"=$3 and s."deletingAt" is null and s."pausedAt" is null`,
          [s.space_id, a.org, a.userId],
        )
      ).rowCount,
    );
  if (a.botId)
    requireDoc(
      (
        await tx.query(
          `select 1 from public.bots b join public.spaces s on s.id=b."spaceId" where b.id=$1 and b."archivedAt" is null and s."organizationId"=$2 and ($3::text is null or s.id=$3)`,
          [a.botId, a.org, s.space_id],
        )
      ).rowCount,
    );
}
export async function lockDocument(tx: DocTx, a: DocActor, id: string, sync = false) {
  await memberContext(tx, a);
  const p = [a.org, id];
  const scope = (
    await tx.query<Scope>(
      "select space_id,source_project_id,source_group_id,customer_id,source_file_space_id from a_doc_assets where org=$1 and id=$2",
      p,
    )
  ).rows[0];
  requireDoc(scope);
  const seqs = await lockFences(tx, a, scope, sync);
  await docLock(tx, a.org, id);
  const asset = (
    await tx.query<Asset>(
      `select * from a_doc_assets where org=$1 and id=$2 and security_state='verified' and deleted_at is null and (customer_expires_at is null or customer_expires_at>clock_timestamp()) for update`,
      p,
    )
  ).rows[0];
  requireDoc(
    asset &&
      (!asset.conversation_id || asset.conversation_id === a.conversationId) &&
      (!asset.bot_id || asset.bot_id === a.botId),
  );
  if (asset.owner_kind === "public_bot_conversation")
    requireDoc(asset.created_member_id === a.memberId && asset.created_by === a.userId);
  const grants = (
    await tx.query<Grant & Seqs>(
      `select *,revoked_at is null and (expires_at is null or expires_at>clock_timestamp()) as active from a_doc_access_grants where org=$1 and doc_id=$2 and member_id=$3 and subject_user_id=$4 and bot_id is not distinct from $5 and conversation_id is not distinct from $6 order by id for update`,
      [...p, a.memberId, a.userId, a.botId, a.conversationId],
    )
  ).rows;
  const epochs = (
    await tx.query<{ subject_user_id: string; revocation_epoch: string }>(
      "select * from a_doc_acl_epochs where org=$1 and doc_id=$2 order by subject_user_id for update",
      p,
    )
  ).rows;
  const tickets = (
    await tx.query<TicketRow>(
      "select * from a_doc_open_tickets where org=$1 and doc_id=$2 and revoked_at is null and expires_at>clock_timestamp() order by id for update",
      p,
    )
  ).rows;
  const water = (user: string) =>
    Number(epochs.find((r) => r.subject_user_id === user)?.revocation_epoch ?? 1);
  return { tx, a, asset, grants, seqs, tickets, global: water("*"), personal: water(a.userId) };
}
export type TicketRow = {
  id: string;
  org: string;
  doc_id: string;
  user_id: string;
  member_id: string;
  session_id: string;
  bot_id: string | null;
  conversation_id: string | null;
  token_hash: string;
  channel_kind: string;
  derived_perm: DocumentPermission;
  bound_revision_id: string;
  bound_etag: string;
  bound_global_epoch: string;
  bound_user_epoch: string;
  expires_at: Date;
};
export type Locked = Awaited<ReturnType<typeof lockDocument>>;
export function fresh(g: Seqs, f: Seqs) {
  return Object.values(columns).every((k) => BigInt(g[k]) >= BigInt(f[k]));
}
export async function authorize(d: Locked, need: DocumentPermission = "read") {
  const { a, asset, grants, seqs, tx } = d;
  await verifySpace(tx, a, asset);
  const active = grants.filter(
    (g) =>
      g.active &&
      (asset.owner_kind !== "public_bot_conversation" ||
        g.source_layer === "public_bot_conv_owner"),
  );
  requireDoc(active.length);
  const grant = active
    .filter((g) => fresh(g, seqs))
    .sort((x, y) => rank[y.effective_perm] - rank[x.effective_perm])[0];
  requireDoc(grant, "SOURCE_FENCE_STALE");
  requireDoc(
    rank[grant.effective_perm] >= rank[need],
    need === "comment" ? "COMMENT_FORBIDDEN_ON_READ" : "WRITE_DOWNGRADED_READONLY",
  );
  return grant;
}
export async function audit(tx: DocTx, a: DocActor, id: string, action: string, rev?: string) {
  await tx.query(
    `insert into a_doc_audit_events(event_id,org,doc_id,revision_id,actor_type,actor_id,actor_member_snapshot_id,actor_member_id,actor_bot_id,action,work_id,attempt_id) values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11)`,
    [
      randomUUID(),
      a.org,
      id,
      rev,
      a.actorType,
      a.actorType === "bot" ? a.botId : a.userId,
      a.memberId,
      a.botId,
      action,
      a.workId,
      a.attemptId,
    ],
  );
}
export async function blocked(pool: Pool, a: DocActor, id: string, reason: string) {
  await engineTx(pool, a.org, async (tx) => {
    await memberContext(tx, a);
    await tx.query(
      `insert into a_doc_block_events(event_id,org,doc_id,actor_user_id,actor_member_snapshot_id,actor_member_id,actor_bot_id,reason_code) values($1,$2,$3,$4,$5,$5,$6,$7)`,
      [randomUUID(), a.org, id, a.userId, a.memberId, a.botId, reason],
    );
  });
}
