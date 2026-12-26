import type { Scope } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import { z } from "zod";

export type EvolutionDB = Pick<PoolClient, "query">;
export const evolutionKinds = [
  "workflow",
  "skill",
  "member_bot",
  "position",
  "create_ai_org",
  "org_charter",
  "enterprise_standard",
] as const;
export type EvolutionKind = (typeof evolutionKinds)[number];
export class EvolutionError extends Error {
  constructor(
    readonly status: 400 | 403 | 409 | 410 | 429,
    readonly code: string,
    message: string,
    readonly nextAction = "请刷新并重新核对",
    readonly currentState?: string,
  ) {
    super(message);
  }
}
export const accessDenied = () =>
  new EvolutionError(403, "ACCESS_REVOKED", "当前会话或负责人权限已失效。", "请重新登录并核对组织");
export const disabled = () =>
  new EvolutionError(403, "FEATURE_DISABLED", "本组织当前未开放这项提案。", "可按权限查看已决记录");
export const drift = () =>
  new EvolutionError(409, "BASE_REVISION_DRIFT", "原版本已变化，请重新提出草案。");
export const consent = () =>
  new EvolutionError(403, "OWNER_CONSENT_REQUIRED", "仅本人可以调整私人技能或岗位。");
const ids = z.array(z.string().min(1)).min(1);
// Signing a recommendation never adds it to the executable evolutionKinds.
export const signedEvolutionPolicy = z.object({
  evolutionRollout: z.strictObject({
    mode: z.enum(["allowlist", "org_owned_teams"]).default("allowlist"),
    orgIds: ids,
    spaceIds: ids.optional(),
    aiOrgIds: ids.optional(),
    allowedKinds: z
      .array(z.enum([...evolutionKinds, "knowledge_patch", "policy_model_hint"]))
      .min(1)
      .optional(),
    personalSpaceIds: ids.optional(),
    personalAllowedKinds: z
      .array(z.enum(["create_ai_org", "org_charter", "enterprise_standard"]))
      .min(1)
      .optional(),
  }),
});
// Without review rules only the separately confirmed personal creation path is eligible.
// Validate the whole signed section before narrowing it. Never discard unknown constraints.
export function personalCreationRollout(org: string, policies: unknown) {
  const rollout = signedEvolutionPolicy.safeParse(policies).data?.evolutionRollout;
  if (
    !rollout?.orgIds.includes(org) ||
    !rollout.personalSpaceIds ||
    !rollout.personalAllowedKinds?.includes("create_ai_org")
  )
    return;
  return {
    mode: "allowlist",
    orgIds: [org],
    personalSpaceIds: rollout.personalSpaceIds,
    personalAllowedKinds: ["create_ai_org"],
  };
}

export type EvolutionTeam = {
  personal?: boolean;
  admin?: boolean;
  epoch?: string;
  id: string;
  name: string;
  leader: string;
  thread: string;
  revision: number;
  member_revision: number;
  revoked: boolean;
  home: string | null;
};
export async function evolutionRollout(
  db: EvolutionDB,
  s: Scope,
  teamId: string | null,
  policies: unknown,
) {
  const parsed = signedEvolutionPolicy.safeParse(policies);
  if (process.env.TORCHLING_AI_ORG_EVOLUTION_PROPOSALS !== "1" || !parsed.success) return [];
  const upper = parsed.data.evolutionRollout;
  if (!upper.orgIds.includes(s.orgId)) return [];
  if (teamId === null) {
    const allowed = upper.personalAllowedKinds;
    if (!upper.personalSpaceIds?.includes(s.spaceId) || !allowed) return [];
    const { rows } = await db.query<{ allowed_kinds: string[] }>(
      `SELECT allowed_kinds FROM torchling_governance.a_governance_rollout WHERE enabled AND org=$1 AND space_id=$2`,
      [s.orgId, s.spaceId],
    );
    return [...new Set(allowed.filter((k) => rows[0]?.allowed_kinds.includes(k)))];
  }
  if (
    !teamId ||
    (upper.mode === "allowlist" &&
      (!upper.spaceIds?.includes(s.spaceId) || !upper.aiOrgIds?.includes(teamId)))
  )
    return [];
  const row = (
    await db.query<{ enabled: boolean; allowed_kinds: string[] }>(
      `SELECT enabled,allowed_kinds FROM torchling_governance.a_evolution_rollout
 WHERE org=$1 AND space_id=$2 AND ai_org_id=$3::uuid`,
      [s.orgId, s.spaceId, teamId],
    )
  ).rows[0];
  if (row?.enabled === false || (!row && upper.mode === "allowlist")) return [];
  return evolutionKinds.filter(
    (k) =>
      k !== "create_ai_org" &&
      k !== "enterprise_standard" &&
      upper.allowedKinds?.includes(k) &&
      (!row || row.allowed_kinds.includes(k)),
  );
}
type Authority = {
  sessionId?: string;
  run?: { id: string; owner: string; fence: string; taskId: string };
  lock?: boolean;
};
export async function evolutionTeam(
  db: EvolutionDB,
  s: Scope,
  { sessionId, run, lock }: Authority,
) {
  if (s.channel !== "native" || (!sessionId && !run)) throw accessDenied();
  const team = (
    await db.query<EvolutionTeam>(
      `SELECT a.id,a.name,a.revision,a.member_revision,a.leader,t.id AS thread,h.space AS home,
 coalesce((SELECT kind='execution-revoked' FROM torchling_governance.a_event e
 WHERE e.org=a.org AND e.space_id=a.space_id AND e.recipient_ref=a.owner_id AND e.stream_id='access:execution:'||a.owner_id ORDER BY seq DESC LIMIT 1),false) AS revoked
 FROM torchling_governance.ai_organizations a
 JOIN public.member m ON m."organizationId"=a.org AND m."userId"=a.owner_id AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN public.spaces sp ON sp.id=a.space_id AND sp."organizationId"=a.org AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=sp.id AND sm."organizationId"=a.org AND sm."userId"=a.owner_id AND sm.role='owner'
 JOIN torchling_governance.ai_org_members am ON am.ai_org=a.id AND am.bot=a.leader
 JOIN public.bots b ON b.id=a.leader AND b."userId"=a.owner_id AND b."spaceId"=a.space_id AND b."archivedAt" IS NULL
 JOIN public.threads t ON t."botId"=b.id AND t."isHome"=true AND t."spaceId"=sp.id AND t."userId"=u.id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 LEFT JOIN torchling_governance.personal_workspaces h ON h.org=a.org AND h.uid=u.id
 WHERE a.org=$1 AND a.archived_at IS NULL AND a.paused_at IS NULL AND a.space_id=$2 AND a.owner_id=$3 AND EXISTS(SELECT 1 FROM torchling_governance.evolution_owned_targets allowed
   WHERE allowed.id=a.id AND allowed.org=a.org AND allowed.owner_id=a.owner_id AND allowed.space_id=a.space_id)
 AND ($4::text IS NULL OR EXISTS(SELECT FROM public.session ss WHERE ss.id=$4 AND ss."userId"=u.id
 AND ss."expiresAt">clock_timestamp() AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=a.org)))` +
        (lock ? " FOR UPDATE OF a" : ""),
      [s.orgId, s.spaceId, s.userId, sessionId ?? null],
    )
  ).rows[0];
  if (!team) throw accessDenied();
  return verifyRun(db, s, team, run);
}
export async function evolutionPersonalHome(
  db: EvolutionDB,
  s: Scope,
  { sessionId, run }: Authority,
) {
  if (s.channel !== "native" || (!sessionId && !run)) throw accessDenied();
  const { rows } = await db.query<EvolutionTeam>(
    `SELECT h.space AS id,h.space AS home,h.main_bot AS leader,t.id AS thread,'私人空间治理' AS name,true AS personal,0 AS revision,0 AS member_revision,
 m.role IN ('owner','admin') AS admin,coalesce(ep.epoch,1)::text AS epoch,
 coalesce((SELECT kind='execution-revoked' FROM torchling_governance.a_event e WHERE e.org=h.org AND e.space_id=h.space AND e.recipient_ref=h.uid AND e.stream_id='access:execution:'||h.uid ORDER BY seq DESC LIMIT 1),false) AS revoked
 FROM torchling_governance.personal_workspaces h
 JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid AND m.role IN ('owner','admin','member')
 JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
 JOIN public.spaces sp ON sp.id=h.space AND sp."organizationId"=h.org AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 JOIN public.space_members sm ON sm."spaceId"=h.space AND sm."organizationId"=h.org AND sm."userId"=h.uid AND sm.role IN ('owner','admin','member')
 JOIN public.bots b ON b.id=h.main_bot AND b."spaceId"=h.space AND b."userId"=h.uid AND b."archivedAt" IS NULL
 JOIN public.threads t ON t."botId"=b.id AND t."isHome"=true AND t."spaceId"=h.space AND t."userId"=h.uid AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 LEFT JOIN torchling_governance.a_enterprise_admin_epochs ep ON ep.org=h.org AND ep.user_id=h.uid
 WHERE h.org=$1 AND h.space=$2 AND h.uid=$3 AND sm.role='owner'
 AND NOT EXISTS(SELECT FROM public.space_members other WHERE other."spaceId"=sp.id AND other."userId"<>h.uid)
 AND ($4::text IS NULL OR EXISTS(SELECT FROM public.session ss WHERE ss.id=$4 AND ss."userId"=h.uid AND ss."expiresAt">clock_timestamp()
 AND (ss."activeOrganizationId" IS NULL OR ss."activeOrganizationId"=h.org)))`,
    [s.orgId, s.spaceId, s.userId, sessionId ?? null],
  );
  if (!rows[0]) throw accessDenied();
  return verifyRun(db, s, rows[0], run);
}
async function verifyRun(db: EvolutionDB, s: Scope, team: EvolutionTeam, run: Authority["run"]) {
  if (run) {
    if (team.revoked || team.leader !== s.botId || team.thread !== s.threadId) throw accessDenied();
    const live = await db.query(
      `SELECT 1 FROM public.runs r JOIN public.attempts t ON t."runId"=r.id AND t.fence=r."leaseFence" AND t.status='running'
 JOIN public.tasks k ON k.id=r."taskId" AND k."botId"=r."botId" AND k."threadId"=r."threadId" AND k."spaceId"=r."spaceId" AND k."userId"=r."userId"
 JOIN public.bots principal ON principal.id=r."botId" AND principal."spaceId"=r."spaceId" AND principal."userId"=r."userId"
 AND principal."parentBotId" IS NULL AND principal."spawnKey" IS NULL
 WHERE r.id=$1 AND r."leaseOwner"=$2 AND r."leaseFence"::text=$3 AND r."taskId"=$4 AND r."threadId"=$5
 AND r."botId"=$6 AND r."spaceId"=$7 AND r."userId"=$8 AND r.status='running' AND r.trigger='user'
 AND NOT EXISTS(SELECT FROM public.attempts prior WHERE prior."runId"=r.id AND prior.fence<>t.fence)
 AND r."leaseExpiresAt">timezone('UTC',clock_timestamp()) AND (r."sourceMessageId" IS NULL OR EXISTS(
 SELECT FROM public.messages msg WHERE msg.id=r."sourceMessageId" AND msg."threadId"=r."threadId" AND msg.role='user'
 AND (msg."authorUserId" IS NULL OR msg."authorUserId"=r."userId"))) FOR SHARE OF r,t`,
      [run.id, run.owner, run.fence, run.taskId, s.threadId, s.botId, s.spaceId, s.userId],
    );
    if (live.rowCount !== 1) throw accessDenied();
  }
  return team;
}
