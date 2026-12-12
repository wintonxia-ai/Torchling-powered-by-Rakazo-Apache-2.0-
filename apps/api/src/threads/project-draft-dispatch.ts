import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";

export const dispatchPrefix = "torchling-draft:";
export function isolatedDraftMode() {
  return process.env.NODE_ENV === "test" && process.env.TORCHLING_ISOLATED_DRAFTS === "1";
}

// The surrounding native message transaction owns the task, the run and both writes below.
export async function bindProjectDispatch(
  tx: Prisma.TransactionClient,
  nonce: string,
  actor: Actor,
  botId: string,
  text: string,
  taskId: string,
) {
  const id = nonce.slice(dispatchPrefix.length);
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)) throw new ORPCError("FORBIDDEN");
  const digest = createHash("sha256").update(text).digest("hex");
  const inserted = await tx.$executeRaw`
    INSERT INTO torchling_governance.chat_task_grants(native_task_id,grant_id,revision,epoch)
    SELECT ${taskId}, d.grant_id,d.revision,d.epoch
    FROM torchling_governance.chat_dispatch d
    JOIN torchling_governance.project_grants g ON g.grant_id=d.grant_id
    JOIN torchling_governance.principals bot ON bot.principal_id=g.principal_id AND bot.bot_id=d.bot_id
    JOIN torchling_governance.principals owner ON owner.principal_id=bot.owner_id AND owner.platform_account_id=d.user_id
    JOIN public.api_keys k ON k.id=bot.platform_account_id AND k."referenceId"=d.user_id
    JOIN public."user" u ON u.id=d.user_id
    JOIN public.bots b ON b.id=d.bot_id AND b."userId"=d.user_id AND b."spaceId"=d.space_id
    JOIN public.spaces s ON s.id=d.space_id
    JOIN public.space_members sm ON sm."spaceId"=d.space_id AND sm."userId"=d.user_id
    JOIN torchling_governance.rakazo_organization_binding org ON org.platform_organization_id=s."organizationId" AND org.organization_id=bot.organization_id
    JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=d.user_id
    WHERE bot.status='active' AND owner.status='active' AND k.enabled IS NOT FALSE AND (k."expiresAt" IS NULL OR k."expiresAt">clock_timestamp())
      AND u."deactivatedAt" IS NULL AND b."archivedAt" IS NULL AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      AND d.id=${id}::uuid AND d.native_task_id IS NULL AND d.expires_at>clock_timestamp()
      AND d.user_id=${actor.userId} AND d.space_id=${actor.spaceId} AND d.bot_id=${botId}
      AND torchling_governance.project_guard(g.project_id,g.approved_by,g.source_epoch) IS NULL
      AND torchling_governance.position_guard(g.principal_id,g.roster_version,g.task_id,'{"resource":"project-draft","tool":"drafts","action":"append"}'::jsonb)
      AND torchling_governance.execution_hold(g.project_id,d.bot_id) IS NULL
      AND d.prompt_digest=${digest} AND g.status='active'
      AND g.revision=d.revision AND g.revocation_epoch=d.epoch AND g.expires_at>clock_timestamp()
    FOR UPDATE OF d FOR SHARE OF g,bot,owner,k,u,b,s,sm,org,m`;
  if (inserted !== 1) throw new ORPCError("FORBIDDEN", { message: "Project dispatch unavailable" });
  await tx.$executeRaw`UPDATE torchling_governance.chat_dispatch SET native_task_id=${taskId} WHERE id=${id}::uuid`;
}
