import { randomUUID } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";
import type { EvolutionDB } from "@rakazo/db/stage-a";
import {
  accessDenied,
  append,
  bindScope,
  drift,
  EvolutionError,
  sanitizeEnterpriseStandardTitle,
} from "@rakazo/db/stage-a";
import { compilePublishedPolicy } from "../../organization/policy-publish.js";
import type { ProposalApply as Apply, Prepared } from "./schemas.js";
import { transactionAdapter } from "./schemas.js";

export async function prepareStandard({ db, s, team, row, plan }: Apply): Promise<Prepared> {
  const d = plan.result.diff;
  if (d.kind !== "enterprise_standard" || !team.admin || team.epoch !== String(row.admin_epoch))
    throw accessDenied();
  const {
    title: rawTitle,
    scope,
    fullContentPreview: content,
    afterVersion: version,
    afterRevision: revision,
    afterEnabled: enabled,
  } = d;
  const title = d.mode === "publish" ? sanitizeEnterpriseStandardTitle(rawTitle) : rawTitle;
  const policy = d.mode === "publish" ? compilePublishedPolicy(content) : undefined;
  const digest = (
    await db.query<{ digest: string }>(
      `SELECT encode(sha256(convert_to(jsonb_build_object('title',$1::text,'scope',$2::text,'content',$3::text)::text,'UTF8')),'hex') AS digest`,
      [title, scope, content],
    )
  ).rows[0]?.digest;
  if (!digest) throw drift();
  return {
    resultRef: "enterprise_standard:r" + revision,
    rollbackRevision: row.base_revision,
    standard: { revision, version, enabled, digest },
    readback: { mode: d.mode, revision, version, enabled, title, contentDigest: d.afterDigest },
    async publish() {
      const changed = policy
        ? await db.query(
            `INSERT INTO torchling_governance.enterprise_standard_versions(org,revision,version,title,scope,content,published_by,publisher,origin,compiled_digest,compiled_digest_sha256,compiled_rules,rules_schema_version)
 SELECT $1,$2::int,$3,$4,$5,$6,u.id,u.name,$8,$9,$10,$11::jsonb,$12 FROM public."user" u WHERE u.id=$7 RETURNING revision,enabled`,
            [
              s.orgId,
              revision,
              version,
              title,
              scope,
              policy.content,
              s.userId,
              policy.origin,
              policy.digest,
              policy.digestSha256,
              JSON.stringify(policy.rules),
              policy.rulesSchemaVersion,
            ],
          )
        : await db.query(
            `UPDATE torchling_governance.enterprise_standard_versions SET enabled=$1 WHERE org=$2 AND revision=$3::int AND version=$4 AND enabled<>$1 RETURNING revision,enabled`,
            [enabled, s.orgId, revision, version],
          );
      if (changed.rows[0]?.revision !== revision || changed.rows[0]?.enabled !== enabled)
        throw drift();
    },
  };
}
// The confirmation client is created by the stage A mount, outside the organization router.
const clients = new Map<string, PrismaClient>();
export function registerEnterprisePool(org: string, pool: PrismaClient | undefined) {
  if (pool) clients.set(org, pool);
  else clients.delete(org);
}
export function enterprisePool(org: string) {
  return clients.get(org);
}
export const revokedAdmin = () =>
  new EvolutionError(
    403,
    "ACCESS_REVOKED",
    "当前企业管理员权限已撤销，待决规范草案已自动作废。",
    "请刷新页面核对最新权限",
    "revoked",
  );

export async function archiveStandards(db: EvolutionDB, s: Scope, epoch: bigint, id?: string) {
  const expired = await db.query<{ id: string }>(
    `SELECT id FROM torchling_governance.a_evolution_proposals
 WHERE org=$1 AND space_id=$2 AND owner_id=$3 AND scope_kind='personal_home' AND kind='enterprise_standard' AND state='pending'
 AND admin_epoch<$4::bigint AND ($5::uuid IS NULL OR id=$5::uuid) ORDER BY id ASC FOR UPDATE`,
    [s.orgId, s.spaceId, s.userId, epoch, id ?? null],
  );
  if (!expired.rows.length) return 0;
  const ids = expired.rows.map((x) => x.id);
  const event = await append(
    db,
    s,
    s.threadId,
    randomUUID(),
    "enterprise-admin-revoked",
    { id: s.botId, rev: String(epoch), digest: "0".repeat(64) },
    "enterprise_standard",
  );
  const result = await db.query(
    "UPDATE torchling_governance.a_evolution_proposals SET state='revoked',updated_at=statement_timestamp() WHERE id=ANY($1::uuid[]) AND state='pending' AND admin_epoch<$2::bigint",
    [ids, epoch],
  );
  if (result.rowCount !== ids.length) throw drift();
  await db.query("SELECT pg_notify('a_live',$1)", [event.event_id]);
  return ids.length;
}
export async function revokeDemotedEnterpriseProposals(
  pool: PrismaClient | undefined,
  orgId: string,
  userId: string,
  demotedEpoch: bigint,
) {
  if (!pool)
    throw Object.assign(new Error("企管提案封存服务暂不可用，请重试。"), {
      code: "ENTERPRISE_ARCHIVE_UNAVAILABLE",
      retryable: true,
    });
  // The epoch is committed already. A delayed cleanup cannot close drafts from a later grant.
  return runAsTenant({ userId, spaceId: "governance" }, () =>
    pool.$transaction(
      async (tx) => {
        const db = transactionAdapter(tx);
        const initial: Scope = {
          orgId,
          userId,
          spaceId: "governance",
          botId: "governance",
          threadId: "governance",
          channel: "native",
        };
        await bindScope(db, initial);
        const home = (
          await db.query<{ space: string; main_bot: string }>(
            `SELECT space,main_bot FROM torchling_governance.personal_workspaces WHERE org=$1 AND uid=$2 AND current_user=session_user AND current_user='rakazo_stage_a_evolution'`,
            [orgId, userId],
          )
        ).rows[0];
        if (!home) return 0;
        const s = { ...initial, spaceId: home.space, botId: home.main_bot };
        await bindScope(db, s);
        const thread = (
          await db.query<{ id: string }>(
            `SELECT id FROM public.threads WHERE "spaceId"=$1 AND "botId"=$2 AND "userId"=$3 AND "groupId" IS NULL AND "externalConversationId" IS NULL`,
            [home.space, home.main_bot, userId],
          )
        ).rows[0];
        if (!thread) throw accessDenied();
        return archiveStandards(db, { ...s, threadId: thread.id }, demotedEpoch);
      },
      { timeout: 20000 },
    ),
  );
}
