import { collectOrphans, referencedDocumentBlob } from "@rakazo/adapters/doc-engine";
import type { AclRevokedEvent } from "@rakazo/contracts/doc-engine";
import type { Pool } from "@rakazo/db";
import type { Asset, DocActor, DocTx, Projection } from "@rakazo/db/doc-engine";
import {
  advanceEpochs,
  docLock,
  engineTx,
  fenceSource,
  fresh,
  hasCollabSchema,
  lockDocument,
  purgeRooms,
  requireDoc,
  verifySpace,
  writeGrant,
} from "@rakazo/db/doc-engine";
import type { Docs } from "./acl-and-tickets.js";
import { configured, hasDocumentRuntime } from "./acl-and-tickets.js";

export type Authority = (tx: DocTx, asset: Asset, actor: DocActor) => Promise<Projection | null>;
export async function syncProjection(d: Docs, a: DocActor, id: string, authority: Authority) {
  requireDoc(d.org === a.org);
  const event = await engineTx(d.pool, a.org, async (tx) => {
    const doc = await lockDocument(tx, a, id, true);
    const next = await authority(tx, doc.asset, a);
    if (next) await verifySpace(tx, a, doc.asset);
    const active = doc.grants.filter((g) => g.active);
    const old = active[0];
    if (!next && !active.length) return null;
    if (
      next &&
      old &&
      active.length === 1 &&
      old.effective_perm === next.perm &&
      old.source_layer === next.layer &&
      old.can_share === !!next.share &&
      old.can_delete === !!next.delete &&
      old.can_promote === !!next.promote &&
      old.can_download === (next.download ?? true) &&
      fresh(old, doc.seqs) &&
      old.expires_at?.getTime() === next.expiresAt?.getTime()
    )
      return null;
    if (active.length)
      await tx.query(
        "update a_doc_access_grants set revoked_at=clock_timestamp(),revoke_reason='source_sync' where org=$1 and id=any($2::uuid[])",
        [a.org, active.map((g) => g.id)],
      );
    if (next) await writeGrant(tx, a, id, next, doc.seqs);
    if (!active.length) return null;
    const kind = !next
      ? "revoke_read"
      : next.perm === "read"
        ? "downgrade_readonly"
        : "downgrade_comment";
    const { rooms, ...epochs } = await advanceEpochs(doc, kind);
    const recipients = doc.tickets
      .filter((t) => t.channel_kind === "api_bearer")
      .map((t) => ({
        topic: ["doc.acl", a.org, id, t.user_id, t.session_id].join(":"),
        user: t.user_id,
      }));
    return { kind, epochs, recipients, rooms };
  });
  if (!event) return null;
  const sent = new Set<string>();
  for (const { topic, user } of event.recipients) {
    if (sent.has(topic)) continue;
    sent.add(topic);
    const target = user === a.userId;
    d.push?.(topic, {
      type: "acl.revoked",
      topic,
      docId: id,
      kind: target ? event.kind : "refresh",
      newGlobalAclEpoch: event.epochs.globalAclEpoch,
      ...(target ? { newUserAclEpoch: event.epochs.userAclEpoch } : {}),
      revokedPerms: !target
        ? []
        : event.kind === "revoke_read"
          ? ["read", "comment", "edit"]
          : event.kind === "downgrade_readonly"
            ? ["comment", "edit"]
            : ["edit"],
      requiresFreshReadTicket: !target || !!event.kind.startsWith("downgrade"),
      effectiveAt: new Date().toISOString(),
      clientDirective:
        target && event.kind === "revoke_read"
          ? "purge_and_blank_immediately"
          : "freeze_readonly_and_reissue_read_ticket",
    });
  }
  const invalidated = invalidateDerived(d, id);
  for (const room of event.rooms) {
    const port = d.collab?.ports[room.engine];
    if (!port) continue;
    const notice: AclRevokedEvent & { targetUserId: string } = {
      targetUserId: a.userId,
      type: "acl.revoked",
      docId: id,
      topic: ["doc.acl", d.org, id, a.userId, a.sessionId].join(":"),
      newGlobalAclEpoch: event.epochs.globalAclEpoch,
      newUserAclEpoch: event.epochs.userAclEpoch,
      ...(event.kind === "revoke_read"
        ? ({ kind: "revoke_read", clientDirective: "purge_and_blank_immediately" } as const)
        : ({
            kind: event.kind === "downgrade_comment" ? "downgrade_comment" : "downgrade_readonly",
            clientDirective: "freeze_readonly_and_reissue_read_ticket",
          } as const)),
    };
    await port.revoke(room, notice).catch(() => d.onMaintenanceError?.("projection"));
  }
  await invalidated;
  return event.epochs;
}
export function referenced(d: Docs, key: string) {
  return engineTx(d.pool, d.org, (tx) => referencedDocumentBlob(tx, d.org, key));
}
// The durable cache owner must tombstone before unlinking. Retry transient failures
// on this instance too, without delaying websocket revocation or room retirement.
const outstanding = new WeakMap<Docs, Set<string>>();
export async function invalidateDerived(d: Docs, id: string, required = false) {
  if (!d.purgeDerived) return;
  try {
    await d.purgeDerived(d.org, id);
    outstanding.get(d)?.delete(id);
  } catch (error) {
    const pending = outstanding.get(d) ?? new Set<string>();
    if (pending.size < 4096) {
      pending.add(id);
      outstanding.set(d, pending);
    }
    d.onMaintenanceError?.("expiry");
    if (required) throw error;
  }
}
export async function purgeExpired(d: Docs) {
  const rows = await engineTx(
    d.pool,
    d.org,
    async (tx) =>
      (
        await tx.query<{ id: string; customer_id: string }>(
          `select id,customer_id from a_doc_assets where org=$1 and customer_expires_at<=clock_timestamp() and customer_purged_at is null order by id`,
          [d.org],
        )
      ).rows,
  );
  for (const { id, customer_id: customer } of rows) {
    if (d.sourcePool && customer) {
      const source = await d.sourcePool.connect();
      try {
        await source.query("begin");
        await fenceSource(
          source,
          d.org,
          [["customer", customer]],
          "document-expiry",
          "customer_expired",
        );
        await source.query("commit");
      } catch (error) {
        await source.query("rollback");
        throw error;
      } finally {
        source.release();
      }
    }
    await invalidateDerived(d, id, true);
    const params = [d.org, id];
    const blobs = await engineTx(
      d.pool,
      d.org,
      async (tx) =>
        (
          await tx.query<{ storage_key: string; storage_backend: Docs["store"]["backend"] }>(
            "select storage_key,storage_backend from a_doc_revisions where org=$1 and doc_id=$2 and purged_at is null" +
              ((await hasCollabSchema(tx))
                ? " union select storage_key,storage_backend from a_doc_office_receipts where org=$1 and doc_id=$2 and storage_key is not null"
                : ""),
            params,
          )
        ).rows,
    );
    for (const b of blobs) {
      const store =
        b.storage_backend === d.store.backend ? d.store : d.readers?.[b.storage_backend];
      requireDoc(store, "BACKEND_UNAVAILABLE", 503);
      await store.remove(b.storage_key);
    }
    await engineTx(d.pool, d.org, async (tx) => {
      await docLock(tx, d.org, id);
      if (
        !(
          await tx.query(
            "select id from a_doc_assets where org=$1 and id=$2 and customer_expires_at<=clock_timestamp() and customer_purged_at is null for update",
            params,
          )
        ).rowCount
      )
        return;
      await tx.query(
        "update a_doc_access_grants set revoked_at=clock_timestamp(),revoke_reason='expired' where org=$1 and doc_id=$2 and revoked_at is null",
        params,
      );
      await tx.query(
        "update a_doc_acl_epochs set revocation_epoch=revocation_epoch+1,last_event_kind='expired',updated_by='system' where org=$1 and doc_id=$2",
        params,
      );
      await tx.query(
        "update a_doc_open_tickets set revoked_at=clock_timestamp(),revoke_reason='expired' where org=$1 and doc_id=$2 and revoked_at is null",
        params,
      );
      await purgeRooms(tx, d.org, id);
      await tx.query("select pg_notify('doc_fence_changed','')");
      await tx.query(
        `update a_doc_ai_patches set ops_json='[]',rationale='[PURGED_EXPIRED]',status='purged_expired' where org=$1 and doc_id=$2`,
        params,
      );
      await tx.query(
        `update a_doc_annotations set anchor_json='{"purged":true}',body_md='[PURGED_EXPIRED]',status='purged_expired' where org=$1 and doc_id=$2`,
        params,
      );
      await tx.query(
        `update a_doc_conversion_jobs set diff_report_json='{"purged":true}',error_code='PURGED_EXPIRED',status='purged_expired' where org=$1 and doc_id=$2`,
        params,
      );
      await tx.query(
        "update a_doc_references set redacted_expired_ref=true where org=$1 and doc_id=$2",
        params,
      );
      await tx.query(
        `update a_doc_revisions set storage_backend='purged_expired',storage_key='purged://'||id::text,size_bytes=0,logical_ir_json=null,outline_json='[]',change_summary='[PURGED_EXPIRED]',purged_at=clock_timestamp() where org=$1 and doc_id=$2`,
        params,
      );
      await tx.query(
        "update a_doc_assets set file_name='[PURGED_EXPIRED]',size_bytes=0,security_state='purged_expired',customer_purged_at=clock_timestamp() where org=$1 and id=$2",
        params,
      );
      await tx.query(
        "insert into a_doc_audit_events(org,doc_id,event_id,actor_type,actor_id,action) values($1,$2,gen_random_uuid(),'system','expiry','customer_purged')",
        params,
      );
    });
  }
  return rows.length;
}
const active = new Set<string>();
export function scheduleCustomerPurge(org: string) {
  const d = configured(org);
  if (!d || active.has(org)) return;
  active.add(org);
  void purgeExpired(d)
    .catch(() => d.onMaintenanceError?.("expiry"))
    .finally(() => active.delete(org));
}

// The notification carries no identities. Read the committed watermarks again on
// this instance, including after reconnect. A missed wake-up never authorizes a read.
export async function catchUp(d: Docs, authority: Authority) {
  const rows = await engineTx(
    d.pool,
    d.org,
    async (tx) =>
      (
        await tx.query<{
          id: string;
          userId: string;
          memberId: string;
          botId: string | null;
          conversationId: string | null;
          sessionId: string;
        }>(
          `select distinct on (g.id) g.doc_id as id,g.subject_user_id as "userId",g.member_id as "memberId",
 g.bot_id as "botId",g.conversation_id as "conversationId",t.session_id as "sessionId"
 from a_doc_access_grants g join a_doc_assets a on a.org=g.org and a.id=g.doc_id
 join a_doc_open_tickets t on t.org=g.org and t.doc_id=g.doc_id and t.member_id=g.member_id
 and t.user_id=g.subject_user_id and t.bot_id is not distinct from g.bot_id
 and t.conversation_id is not distinct from g.conversation_id
 where g.org=$1 and g.revoked_at is null and t.channel_kind='api_bearer'
 and t.expires_at>clock_timestamp() and t.revoked_at is null
 and (a.customer_expires_at is null or a.customer_expires_at>clock_timestamp())
 and exists(select from (values
 ('user_all',g.subject_user_id,g.user_fence_seq),('role_subject',g.subject_user_id,g.role_fence_seq),
 ('space',a.space_id,g.space_fence_seq),('customer',a.customer_id,g.customer_fence_seq),
 ('project',a.source_project_id,g.project_fence_seq),('group',a.source_group_id,g.group_fence_seq),
 ('file_space',a.source_file_space_id,g.file_space_fence_seq)) as domain(kind,key,seq)
 left join a_doc_revocation_fences f on f.org=g.org and f.scope_kind=domain.kind and f.scope_key=domain.key
 where domain.key is not null and (f.fence_seq is null or f.fence_seq>domain.seq))
 order by g.id,t.issued_at desc`,
          [d.org],
        )
      ).rows,
  );
  for (const { id, ...identity } of rows) {
    try {
      await syncProjection(d, { ...identity, org: d.org, actorType: "human" }, id, authority);
    } catch {
      d.onMaintenanceError?.("projection");
    }
  }
  return rows.length;
}
function watchSources(d: Docs, authority: Authority) {
  let stopped = false,
    running = false,
    dirty = false;
  let disconnect: (() => void) | undefined;
  const failed = () => d.onMaintenanceError?.("projection");
  const wake = async () => {
    dirty = true;
    if (running) return;
    running = true;
    try {
      while (!stopped && dirty) {
        dirty = false;
        await catchUp(d, authority);
        await d.recheckSubscriptions?.();
      }
    } catch {
      failed();
    } finally {
      running = false;
    }
  };
  const connect = async () => {
    if (stopped || disconnect) return;
    const tx = await d.pool.connect();
    if (stopped || disconnect) {
      tx.release();
      return;
    }
    const release = () => {
      tx.off("notification", wake);
      tx.off("error", release);
      tx.off("end", release);
      if (disconnect !== release) return;
      disconnect = undefined;
      tx.release(true);
    };
    disconnect = release;
    tx.on("notification", wake);
    tx.on("error", release);
    tx.on("end", release);
    try {
      await tx.query("listen doc_fence_changed");
      await wake();
    } catch {
      release();
      failed();
    }
  };
  void connect().catch(failed);
  const backup = setInterval(() => {
    void (disconnect ? wake() : connect()).catch(failed);
  }, 30000);
  backup.unref();
  return () => {
    stopped = true;
    clearInterval(backup);
    disconnect?.();
  };
}
export function maintenance(d: Docs) {
  const stopWatch = d.authority ? watchSources(d, d.authority) : undefined;
  const gc = setInterval(() => {
    void collectOrphans(d.store, d.org, (key) => referenced(d, key)).catch(() =>
      d.onMaintenanceError?.("gc"),
    );
  }, 3600000);
  const expiry = setInterval(() => {
    scheduleCustomerPurge(d.org);
    for (const id of Array.from(outstanding.get(d) ?? []).slice(0, 16))
      void invalidateDerived(d, id);
    void retireExpiredRooms(d).catch(() => d.onMaintenanceError?.("expiry"));
  }, 30000);
  gc.unref();
  expiry.unref();
  return () => {
    stopWatch?.();
    clearInterval(gc);
    clearInterval(expiry);
  };
}

export async function fenceAppointment(
  tx: Pick<Pool, "query">,
  sid: string,
  id: string,
  actor: string,
) {
  if (
    !process.env.DOC_ENGINE_DATABASE_URL &&
    !hasDocumentRuntime() &&
    !(
      await tx.query("select to_regclass('torchling_governance.a_doc_revocation_fences') as fences")
    ).rows[0]?.fences
  )
    return;
  const scope = (
    await tx.query(
      `select to_regclass('torchling_governance.a_doc_revocation_fences') as fences,e.org_id as org,g.bot,c.space,
 current_setting('app.space_id',true) as previous
 from torchling_governance.gov_employee($1) e
 cross join torchling_governance.gov_requests($1,null,null,$2) r
 join torchling_governance.gov_subjects($1) g on g.id=(r->>'target')::uuid
 join torchling_governance.public_chat_state c on c.bot=g.bot and c.org=e.org_id`,
      [sid, id],
    )
  ).rows[0];
  requireDoc(scope?.org && scope?.bot);
  // Pre-cutover tenants have no document grants. A configured engine must never skip its fence.
  requireDoc(scope.fences);
  await tx.query("select set_config('app.space_id',$1,true)", [scope.space]);
  const owner = (
    await tx.query('select "userId" as uid from public.bots where id=$1 and "spaceId"=$2', [
      scope.bot,
      scope.space,
    ])
  ).rows[0];
  await tx.query("select set_config('app.space_id',$1,true)", [scope.previous ?? ""]);
  requireDoc(owner?.uid);
  await fenceSource(tx, scope.org, [["role_subject", owner.uid]], actor, "role_transition");
}

export async function fenceRemovedFile(
  tx: Pick<Pool, "query">,
  org: string,
  id: string,
  actor: string,
  publisher?: string,
) {
  if (!publisher && !configured(org)) return;
  requireDoc(publisher);
  await fenceSource(
    tx,
    org,
    [
      ["user_all", publisher],
      ["ref_target", `knowledge_source:${id}`],
    ],
    actor,
    "public_file_removed",
  );
}

// Never evict the last trusted Y state or a pending review on lease expiry.
async function retireExpiredRooms(d: Docs) {
  const ids = await engineTx(d.pool, d.org, async (tx) => {
    if (!(await hasCollabSchema(tx))) return [];
    return (
      await tx.query<{ doc_id: string }>(
        `select doc_id from a_doc_collab_rooms where org=$1 and
     phase in ('active','draining') and expires_at<=clock_timestamp() order by expires_at limit 100`,
        [d.org],
      )
    ).rows;
  });
  for (const { doc_id: id } of ids) {
    const rooms = await engineTx(d.pool, d.org, async (tx) => {
      await docLock(tx, d.org, id);
      const p = [d.org, id];
      const ended = await tx.query<{ room_id: string; engine: "office" | "yjs" }>(
        `update a_doc_collab_rooms set phase='revoked',updated_at=clock_timestamp()
      where org=$1 and doc_id=$2 and phase in ('active','draining') and expires_at<=clock_timestamp() returning room_id,engine`,
        p,
      );
      if (ended.rowCount)
        await tx.query(
          "update a_doc_collab_members set revoked_at=clock_timestamp() where org=$1 and doc_id=$2 and revoked_at is null and expires_at<=clock_timestamp()",
          p,
        );
      return ended.rows;
    });
    for (const r of rooms)
      await d.collab?.ports[r.engine]?.close({ org: d.org, docId: id, roomId: r.room_id });
  }
}
