import { extractAuthorizedComfyBindings, resolveAuthorizedComfyTools } from "@rakazo/adapters";
import type {
  VisualCreateSessionRequest,
  VisualPermissions,
} from "@rakazo/contracts/visual-studio";
import { ClientError } from "@rakazo/core";
import type { BoundTorchSkill, PoolClient, PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, contentEncryptionOf } from "@rakazo/db";
import type { StoredVisualSession, VisualStoreScope } from "@rakazo/db/visual-studio";
import type { Context, Group } from "../torchling-groups/model.js";
import { GroupError } from "../torchling-groups/model.js";
import { authorize, lockGroup, member } from "../torchling-groups/store.js";
import { taggedClient } from "./audit.js";
import { safeLabel } from "./sanitizer.js";

export type VisualActor = VisualStoreScope & { loginId: string };
export type Access = {
  displayName: string;
  boundBotId: string;
  permissions: VisualPermissions;
  group?: { ctx: Context; g: Group };
};
export class VisualDenied extends ClientError {
  constructor(readonly status: 403 | 404 = 403) {
    super(status === 403 ? "FORBIDDEN" : "NOT_FOUND", "没有视觉会话访问权限");
  }
}

export function permissionsFor(input: {
  owner: boolean;
  group?: {
    role: "owner" | "admin" | "member";
    frozen: boolean;
    manager: boolean;
    approver: boolean;
  };
  skilled: boolean;
}): VisualPermissions {
  const { owner, group, skilled } = input;
  if (!group && !owner) throw new VisualDenied(404);
  const manager =
    group && (group.role === "owner" || (group.role === "admin" && !group.frozen) || group.manager);
  return {
    canView: true,
    canCreate: skilled,
    canIterate: skilled || (!!group && (owner || !!manager)),
    canApprove: owner || !!manager || !!group?.approver,
  };
}

async function groupSkill(tx: PoolClient, a: VisualActor, id: string) {
  // The role fallback is limited to the caller's own Bots and inherited positions.
  // Direct bindings on unrelated Bots never confer a group permission.
  const { rows } = await tx.query<BoundTorchSkill & { bot: string }>(
    `
 WITH candidates AS MATERIALIZED (
   SELECT b.id,b."spaceId",p.subject_id IS NOT NULL AS in_group
   FROM public.bots b
   LEFT JOIN torchling_governance.group_participants p ON p.org=$1 AND p.space_id=$2
     AND p.group_id=$4 AND p.kind='bot' AND p.subject_id=b.id
     AND p.left_at IS NULL AND p.revoked_at IS NULL
   WHERE b."archivedAt" IS NULL AND (p.subject_id IS NOT NULL OR (b."spaceId"=$2 AND b."userId"=$3))
 )
 SELECT b.id AS bot,r.role_key AS role,r.role_name AS "roleName",r.skill,r.version,r.mode,r.active,r.item,r.params
 FROM candidates b
 CROSS JOIN LATERAL torchling_governance.bot_skill_rows($1,$3,b."spaceId",b.id) r
 WHERE (b.in_group OR r.role_key NOT LIKE 'direct/%')
 AND r.skill='SK-701' AND r.state='enabled' AND r.active
 ORDER BY b.in_group DESC,b.id,r.role_key`,
    [a.orgId, a.spaceId, a.userId, id],
  );
  return rows.find((row) => extractAuthorizedComfyBindings([row]).comfy_generate_2d)?.bot;
}

async function resolve(
  tx: PoolClient,
  prisma: PrismaClient,
  a: VisualActor,
  target: StoredVisualSession | VisualCreateSessionRequest,
): Promise<Access> {
  const { spaceId, userId, orgId } = a;
  if (!orgId || orgId !== companyWorkspaceOrg()) throw new VisualDenied();
  const {
    rows: [actor],
  } = await tx.query<{ name: string; manager: boolean }>(
    `
 SELECT u.name,(m.role IN ('owner','admin') OR sm.role IN ('owner','admin') OR v.manager) AS manager
 FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 JOIN torchling_governance.visible_workspaces($1,$3) v ON v.id=$2
 JOIN public.spaces s ON s.id=$2 AND s."organizationId"=$1 AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
 LEFT JOIN public.space_members sm ON sm."spaceId"=$2 AND sm."userId"=$3 AND sm."organizationId"=$1
 WHERE m."organizationId"=$1 AND m."userId"=$3 AND m.role IN ('owner','admin','member')`,
    [orgId, spaceId, userId],
  );
  if (!actor) throw new VisualDenied();
  const displayName = safeLabel(actor.name, "成员");
  const existing = "sessionId" in target ? target : null;
  const owner = !existing || existing.creatorUserId === userId;
  if (target.scopeType === "bot_thread") {
    const botId = "botId" in target ? target.botId : target.boundBotId;
    if (
      !owner ||
      !(
        await tx.query(
          `SELECT 1 FROM public.threads t JOIN public.bots b ON b.id=t."botId" AND b."spaceId"=t."spaceId"
 WHERE t.id=$1 AND t."spaceId"=$2 AND t."userId"=$3 AND t."botId"=$4 AND t."groupId" IS NULL AND b."archivedAt" IS NULL`,
          [target.threadId, spaceId, userId, botId],
        )
      ).rowCount
    )
      throw new VisualDenied(404);
    const skilled =
      (await resolveAuthorizedComfyTools(taggedClient(tx), { spaceId, userId, botId }))
        .generate2d === true;
    return { displayName, boundBotId: botId, permissions: permissionsFor({ owner, skilled }) };
  }
  if (!target.groupId) throw new VisualDenied(404);
  const ctx = await authorize(
    tx,
    { org: orgId, spaceId, userId },
    contentEncryptionOf(prisma)?.ring,
  );
  const g = await lockGroup(ctx, target.groupId, !existing);
  if (g.dissolved_at) throw new VisualDenied(404);
  const participant = await member(ctx, g);
  if (participant.kind !== "human" || participant.subject_id !== userId)
    throw new VisualDenied(404);
  const skillBot = await groupSkill(tx, a, g.group_id);
  const boundBotId = existing?.boundBotId ?? skillBot;
  if (!boundBotId) throw new VisualDenied();
  return {
    displayName,
    boundBotId,
    group: { ctx, g },
    permissions: permissionsFor({
      owner,
      skilled: !!skillBot,
      group: {
        role: participant.role,
        frozen: g.management_frozen,
        manager: actor.manager === true,
        approver: existing?.approverUserIds.includes(userId) === true,
      },
    }),
  };
}

export async function checkAccess(
  tx: PoolClient,
  prisma: PrismaClient,
  actor: VisualActor,
  target: StoredVisualSession | VisualCreateSessionRequest,
  permission: keyof VisualPermissions,
) {
  try {
    const access = await resolve(tx, prisma, actor, target);
    if (access.permissions[permission] !== true) throw new VisualDenied();
    return access;
  } catch (error) {
    if (error instanceof VisualDenied) throw error;
    throw new VisualDenied(error instanceof GroupError && error.status === 404 ? 404 : 403);
  }
}
