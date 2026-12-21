import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { publishThenCommit } from "@rakazo/adapters/doc-engine";
import {
  promotionIntent,
  promotionRequest,
  referenceKind,
  referenceRequest,
} from "@rakazo/contracts";
import type { DocActor, Fence, TargetAuthority } from "@rakazo/db/doc-engine";
import {
  bindReference,
  checkQuota,
  consumePromotion,
  DocError,
  engineTx,
  lockDocument,
  lockDomains,
  lockFences,
  memberContext,
  promotionSource,
  requireDoc,
  scopedReferences,
  verifySpace,
} from "@rakazo/db/doc-engine";
import type { Hono } from "hono";
import { z } from "zod";
import { workReader } from "../torchling-work/access.js";
import { docId, docs, jsonBody } from "./acl-and-tickets.js";
import type { P2Docs } from "./resumable-uploads.js";
import {
  customerScope,
  diskRights,
  existingDisks,
  sourceRead,
  sourceSession,
} from "./resumable-uploads.js";
import { readBytes } from "./revisions-and-stream.js";
import { referenced } from "./revocation-sync.js";

type ReferenceDocs = P2Docs & { targetAuthority?: TargetAuthority; promotionSecret?: string };
// A target permission authorizes the reference only. The engine still checks
// the source document, active membership, and the subject and target fences.
export function targetAuthority(d: ReferenceDocs): TargetAuthority {
  if (d.targetAuthority) return d.targetAuthority;
  return async (a, v) => {
    if (a.org !== d.org || a.actorType !== "human" || a.botId || a.conversationId) return null;
    // The store checks private bookmarks directly, including creator identity on legacy reads.
    if (v.targetKind === "private_bookmark")
      return !v.targetSpaceId && v.targetId === a.memberId ? "manage" : null;
    const space = v.targetSpaceId;
    if (!space) return null;
    return sourceRead(d, a, space, async (tx) => {
      const member = (
        await tx.query<{ admin: boolean; owner: boolean }>(
          `select m.role in ('owner','admin') as admin, sm.role='owner' as owner
           from public.member m join public."user" u on u.id=m."userId"
           join public.space_members sm on sm."organizationId"=m."organizationId" and sm."userId"=m."userId"
           join public.spaces s on s.id=sm."spaceId" and s."organizationId"=sm."organizationId"
           where m."organizationId"=$1 and s.id=$2 and m.id=$3 and m."userId"=$4
           and m.role in ('owner','admin','member') and sm.role in ('owner','member')
           and u."deactivatedAt" is null and s."pausedAt" is null and s."deletingAt" is null`,
          [a.org, space, a.memberId, a.userId],
        )
      ).rows[0];
      if (!member) return null;
      const p = [a.org, space, v.targetId, a.userId];
      switch (v.targetKind) {
        case "file_space_folder": {
          const disk = await diskRights(d, a, v.targetId, false, () => existingDisks(tx, a), space);
          if (disk.source_file_space_id !== v.targetId) return null;
          return disk.grant.perm === "edit" ? "manage" : "read";
        }
        case "work_order_input": {
          const row = (
            await tx.query(
              `select creator_id=$3 as allowed from torchling_governance.work_orders
               where org=$1 and space_id=$2 and id::text=$4 and ${workReader}`,
              [a.org, space, a.userId, v.targetId],
            )
          ).rows[0];
          return row?.allowed ? "collaborate" : row ? "read" : null;
        }
        case "work_delivery_t32": {
          const row = (
            await tx.query(
              `select (reviewer_id=$3 or t.submitter_id=$3 or t.delegated_by_user_id=$3) as allowed
               from torchling_governance.work_deliveries t join torchling_governance.work_orders
                 on work_orders.id=t.work_id and work_orders.org=t.org and work_orders.space_id=t.space_id
               where t.org=$1 and t.space_id=$2 and (t.id::text=$4 or work_orders.id::text=$4)
               and t.criteria_version=$5 and t.batch_no=$6
               and (${workReader} or t.submitter_id=$3 or t.delegated_by_user_id=$3)`,
              [a.org, space, a.userId, v.targetId, v.businessVersion, v.batchNo],
            )
          ).rows[0];
          return row?.allowed ? "deliver" : row ? "read" : null;
        }
        case "goal_evidence": {
          const row = (
            await tx.query(
              "select owner_id=$4 as allowed from torchling_governance.goals where org=$1 and space_id=$2 and id::text=$3",
              p,
            )
          ).rows[0];
          return row?.allowed ? "edit" : row ? "read" : null;
        }
        case "milestone": {
          const row = (
            await tx.query(
              `select g.owner_id=$4 as allowed from torchling_governance.a_w5_goal_milestones ms
             join torchling_governance.goals g on g.org=ms.org and g.space_id=ms.space_id and g.id=ms.goal_id
             where ms.org=$1 and ms.space_id=$2 and ms.id::text=$3`,
              p,
            )
          ).rows[0];
          return row?.allowed ? "edit" : row ? "read" : null;
        }
        case "workflow": {
          const row = (
            await tx.query(
              `select w.status<>'archived' and ($5::boolean or ao.owner_id=$4
               or (ao.id is null and $6::boolean)) as allowed
             from torchling_governance.a_cross_org_workflows w
             left join torchling_governance.ai_organizations ao on ao.org=w.org and ao.space_id=$2
             where w.org=$1 and $2=any(w.involved_space_ids) and w.id::text=$3`,
              [...p, member.admin, member.owner],
            )
          ).rows[0];
          return row?.allowed ? "write" : row ? "read" : null;
        }
        case "skill": {
          const row = (
            await tx.query(
              `select s.source='user' and (s."organizationId" is null or $5::boolean) as allowed
             from public.agent_skills s
             where s.id=$3 and ((s."organizationId"=$1 and exists (select 1 from public.spaces home
               where home."organizationId"=$1 and home."isDefault" and home."deletingAt" is null)) or (s."organizationId" is null and s."userId"=$4
               and (s."spaceId"=$2 or s."allSpaces" or exists (
                 select 1 from public.agent_skill_spaces av where av."skillId"=s.id and av."spaceId"=$2 and av."userId"=$4))))
             and not exists (select 1 from torchling_governance.a_skill_lifecycle l
               where l.org_id=$1 and l.skill_id=s.id and l.status<>'active')`,
              [...p, member.admin],
            )
          ).rows[0];
          return row?.allowed ? "write" : row ? "read" : null;
        }
        case "enterprise_standard_version": {
          if (!member.admin) return null;
          const row = (
            await tx.query(
              `select 1 from torchling_governance.enterprise_standard_versions s
             join torchling_governance.a_evolution_decisions d on d.org=s.org and d.result_ref='enterprise_standard:r'||s.revision
             where s.org=$1 and d.space_id=$2 and s.revision::text=$3 and d.actor_id=$4
             and d.proposal_kind='enterprise_standard' and d.decision='confirmed'
             and s.enabled and s.published_at<=now() and ($5::int is null or s.revision=$5)`,
              [...p, v.businessVersion ?? null],
            )
          ).rows[0];
          return row ? "approved" : null;
        }
        case "ai_org_charter": {
          const row = (
            await tx.query(
              `select 1 from torchling_governance.ai_organizations ao
             join torchling_governance.a_evolution_decisions d on d.org=ao.org and d.ai_org_id=ao.id
             where ao.org=$1 and ao.space_id=$2 and ao.id::text=$3 and ao.owner_id=$4 and d.actor_id=$4
             and d.proposal_kind='org_charter' and d.decision='confirmed'
             and d.result_ref='ai_org_charter:'||ao.id||':r'||ao.revision
             and ($5::int is null or ao.revision=$5)`,
              [...p, v.businessVersion ?? null],
            )
          ).rows[0];
          return row ? "approved" : null;
        }
        case "knowledge_source": {
          const row = (
            await tx.query(
              `select 1 from torchling_governance.public_chat_state c
             join public.bots b on b.id=c.bot and b."spaceId"=c.space and b."archivedAt" is null
             left join torchling_governance.representative_posts p on p.bot=c.bot
             left join torchling_governance.workspace_requests w on w.id=p.request and w.org=c.org and w.result_id=c.bot and w.state='approved'
             where c.org=$1 and c.space=$2 and c.reason is null
             and (p.recipients is null or $4=any(p.recipients) or w.applicant=$4)
             and ($5::boolean or w.applicant=$4)
             and (exists (select 1 from torchling_governance.public_bot_files f where f.bot=c.bot and f.id::text=$3)
               or exists (select 1 from torchling_governance.a_doc_assets f where f.org=c.org and f.id::text=$3
                 and f.owner_kind='bot_knowledge' and f.owner_object_id=c.bot and f.source_kind='public_bot_file'
                 and f.deleted_at is null and f.security_state='verified'))`,
              [...p, member.admin],
            )
          ).rows[0];
          return row ? "write" : null;
        }
        case "local_engineering": {
          // The target is a specific live local binding, never a path or a device name.
          const row = (
            await tx.query(
              `select h.permission_mode='workspace_write_approved' as allowed
             from torchling_governance.a_bot_harness_profiles h
             join torchling_governance.a_runtime_nodes n on n.org=h.org and n.space_id=h.space_id
               and n.user_id=h.user_id and n.device_id=h.device_id
             where h.org=$1 and h.space_id=$2 and h.binding_id::text=$3 and h.user_id=$4
             and n.enabled and n.node_kind='local' and n.isolation_verified
             and exists (select 1 from torchling_governance.device_current_binding(
               h.org,h.space_id,$5,h.bot_id,h.device_id,h.binding_id,h.binding_version))`,
              [...p, a.sessionId],
            )
          ).rows[0];
          return row?.allowed ? "write" : row ? "read" : null;
        }
        default:
          return null;
      }
    });
  };
}
type Intent = z.infer<typeof promotionIntent>;
function signingKey(d: ReferenceDocs) {
  const secret = d.promotionSecret ?? process.env.DOCUMENT_PROMOTION_HMAC_SECRET;
  requireDoc(secret && secret.length >= 32, "PROMOTION_UNAVAILABLE", 503);
  return secret;
}
function signature(d: ReferenceDocs, a: DocActor, id: string, v: Intent, nonce: string) {
  return createHmac("sha256", signingKey(d))
    .update(
      JSON.stringify([
        a.org,
        a.memberId,
        a.sessionId,
        a.botId,
        a.conversationId,
        id,
        promotionIntent.parse(v),
        nonce,
      ]),
    )
    .digest("base64url");
}
export function confirmPromotion(d: ReferenceDocs, a: DocActor, id: string, v: Intent) {
  const nonce = `${Date.now()}.${randomBytes(24).toString("base64url")}`;
  return `${nonce}.${signature(d, a, id, v, nonce)}`;
}
function verifyConfirmation(d: ReferenceDocs, a: DocActor, id: string, v: Intent, token: string) {
  const [, time, random, mac] = /^(\d{13})\.([\w-]{32})\.([\w-]{43})$/.exec(token) ?? [];
  requireDoc(
    mac &&
      Number(time) <= Date.now() &&
      Date.now() - Number(time) <= 300000 &&
      timingSafeEqual(Buffer.from(mac), Buffer.from(signature(d, a, id, v, `${time}.${random}`))),
    "INVALID_CONFIRMATION",
  );
  return createHash("sha256").update(token).digest("hex");
}
async function promote(
  d: ReferenceDocs,
  a: DocActor,
  id: string,
  v: z.infer<typeof promotionRequest>,
) {
  const token = verifyConfirmation(
    d,
    a,
    id,
    promotionIntent.parse(
      Object.fromEntries(Object.entries(v).filter(([k]) => k !== "confirmToken")),
    ),
    v.confirmToken,
  );
  const targetId = randomUUID();
  const source = await engineTx(d.pool, a.org, async (tx) => {
    const doc = await lockDocument(tx, a, id);
    const r = await promotionSource(doc, v.sourceRevisionId);
    return { r, asset: doc.asset };
  });
  const bytes = await readBytes(d, source.r);
  const namespace: "torchling-artifacts" | "torchling-knowledge" =
    v.action === "promote_to_delivery" ? "torchling-artifacts" : "torchling-knowledge";
  const target = async () => {
    const disk = await diskRights(d, a, v.targetOwnerObjectId);
    requireDoc(
      disk.ownerKind === v.targetOwnerKind &&
        disk.ownerId === v.targetOwnerObjectId &&
        (!disk.source_project_id || disk.source_project_id === v.targetSpaceId),
    );
    return disk;
  };
  const initial = await target();
  const scopes: Fence[] = [
    ["space", v.targetSpaceId],
    ["file_space", initial.source_file_space_id],
  ];
  if (initial.source_project_id) scopes.push(["project", initial.source_project_id]);
  const scope = await customerScope(
    d,
    a,
    v.targetOwnerKind,
    v.targetOwnerObjectId,
    v.targetSpaceId,
  );
  if (scope.customer_id) scopes.push(["customer", scope.customer_id]);
  return publishThenCommit(
    d.store,
    { org: a.org, name: source.asset.file_name, docId: targetId, namespace, bytes },
    (p) =>
      engineTx(d.pool, a.org, async (tx) => {
        await lockDomains(tx, a, id, scopes, [targetId]);
        const disk = await target();
        requireDoc(disk.source_file_space_id === initial.source_file_space_id);
        const doc = await lockDocument(tx, a, id);
        const parent = doc.asset;
        requireDoc(
          !parent.customer_id || !scope.customer_id || parent.customer_id === scope.customer_id,
        );
        const until = Math.min(
          parent.customer_expires_at?.getTime() ?? Infinity,
          scope.customerExpiresAt?.getTime() ?? Infinity,
        );
        const dest = {
          ...disk,
          namespace,
          id: targetId,
          name: parent.file_name,
          sourceKind: "native_upload",
          space_id: v.targetSpaceId,
          customer_id: parent.customer_id ?? scope.customer_id,
          customerExpiresAt: Number.isFinite(until) ? new Date(until) : undefined,
        };
        const actor = { ...a, botId: null, conversationId: null };
        await verifySpace(tx, actor, dest);
        const f = await lockFences(tx, actor, dest);
        await checkQuota(tx, a.org, disk, p.size);
        return consumePromotion(
          doc,
          p,
          v.sourceRevisionId,
          dest,
          disk.grant,
          f,
          v.action,
          token,
          v.reason,
        );
      }),
    (key) => referenced(d, key),
  );
}
export function mountReferencesAndPromotion(app: Hono, d: ReferenceDocs) {
  const path = `${docs}/:docId`,
    access = targetAuthority(d);
  app.post(`${path}/references`, async (c) => {
    const a = await sourceSession(c, d),
      id = docId(c),
      input = referenceRequest.parse(await jsonBody(c));
    return c.json({ referenceBinding: await bindReference(d.pool, a, id, input, access) });
  });
  app.get(`${path}/references`, async (c) =>
    c.json({
      ok: true,
      ...(await scopedReferences(d.pool, await sourceSession(c, d), docId(c), access)),
    }),
  );
  app.get(`${docs}/references`, async (c) => {
    const a = await sourceSession(c, d);
    const v = z
      .object({ targetKind: referenceKind, targetId: z.string().min(1).max(160) })
      .parse(c.req.query());
    const ids = await engineTx(d.pool, a.org, async (tx) => {
      await memberContext(tx, a);
      return (
        await tx.query<{ doc_id: string }>(
          "select distinct doc_id from a_doc_references where org=$1 and target_kind=$2 and target_id=$3 and removed_at is null and not redacted_expired_ref order by doc_id limit 100",
          [a.org, v.targetKind, v.targetId],
        )
      ).rows;
    });
    const refs = [];
    for (const { doc_id: id } of ids) {
      try {
        const rows = await scopedReferences(d.pool, a, id, access);
        if ("references" in rows)
          refs.push(
            ...rows.references.filter(
              (r) => r.targetKind === v.targetKind && r.targetId === v.targetId,
            ),
          );
      } catch (e) {
        if (!(e instanceof DocError && e.status === 403)) throw e;
      }
    }
    return c.json({ references: refs });
  });
  app.delete(path, async (c) => {
    const a = await sourceSession(c, d);
    const selection =
      c.req.raw.body === null
        ? "all"
        : z
            .strictObject({ referenceIds: z.array(z.uuid()).min(1).max(100) })
            .parse(await jsonBody(c)).referenceIds;
    return c.json(await scopedReferences(d.pool, a, docId(c), access, selection));
  });
  app.post(`${path}/promotion/confirm`, async (c) => {
    const a = await sourceSession(c, d),
      id = docId(c),
      v = promotionIntent.parse(await jsonBody(c));
    await engineTx(d.pool, a.org, async (tx) =>
      promotionSource(await lockDocument(tx, a, id), v.sourceRevisionId),
    );
    return c.json({ confirmToken: confirmPromotion(d, a, id, v) });
  });
  app.post(`${path}/promote`, async (c) =>
    c.json(
      await promote(
        d,
        await sourceSession(c, d),
        docId(c),
        promotionRequest.parse(await jsonBody(c)),
      ),
    ),
  );
}
