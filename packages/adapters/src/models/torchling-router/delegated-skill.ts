import { botMessageContext } from "@rakazo/core";
import { storedMessageBlocks, type PrismaClient } from "@rakazo/db";

type Run = { id: string; spaceId: string; userId: string; botId: string; taskId: string };

// Offer only the named, role-bound private method for this admitted child run.
// Re-run the same checks when reading the body, including after a role change.
export async function namedDelegatedSkills(db: Pick<PrismaClient, "$queryRaw" | "run">, org: string, run: Run, read?: {name?: string; skillId?: string}) {
  const active = await db.run.findFirst({
    where: {id:run.id,taskId:run.taskId,botId:run.botId,userId:run.userId,spaceId:run.spaceId,trigger:"bot_message",status:"running"},
    select: {sourceMessage: {select:{id:true,blocks:true}}},
  });
  const msg = active?.sourceMessage;
  // Private message blocks are decrypted by the native client, never by raw SQL.
  const handoff = msg && botMessageContext(storedMessageBlocks(msg));
  if (!msg || handoff?.intent !== "request" || !handoff.returnToMessageId) return [];
  return db.$queryRaw<{id:string; name:string; content:string|null}[]>`
    SELECT n.id,n.name,CASE WHEN ${!!read} THEN n.content END AS content
    FROM torchling_governance.task_delegations d
    JOIN public.runs r ON r.id=d.child_run AND r."botId"=d.executor AND r."spaceId"=d.space AND r."userId"=d.uid
    JOIN public.tasks t ON t.id=r."taskId" AND t."botId"=r."botId" AND t."spaceId"=d.space
    JOIN public.messages incoming ON incoming.id=r."sourceMessageId" AND incoming."threadId"=r."threadId" AND incoming."runId"=r.id AND incoming.role='user'
    JOIN torchling_governance.private_skill_workspaces h ON h.org=d.org AND h.uid=d.uid AND h.space=d.space
    JOIN public.bots b ON b.id=d.executor AND b."spaceId"=d.space AND b."userId"=d.uid AND b."archivedAt" IS NULL
    JOIN public.spaces s ON s.id=d.space AND s."organizationId"=d.org AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
    JOIN public.member m ON m."organizationId"=d.org AND m."userId"=d.uid
    JOIN public."user" u ON u.id=d.uid AND u."deactivatedAt" IS NULL
    JOIN torchling_governance.task_role_bindings k ON k.org=d.org AND k.uid=d.uid AND k.space=d.space AND k.bot=b.id AND k.task=t.id AND k.role_key=d.role_key
    JOIN torchling_governance.personal_skill_training p ON p.org=d.org AND p.uid=d.uid AND p.space=d.space AND k.role_key=ANY(p.roles)
    JOIN public.agent_skills n ON n.id=p.skill AND n."spaceId"=d.space AND n."userId"=d.uid AND n."organizationId" IS NULL AND n.source='user' AND NOT n."allSpaces"
    WHERE d.org=${org} AND d.space=${run.spaceId} AND d.uid=${run.userId} AND d.executor=${run.botId} AND r.id=${run.id} AND t.id=${run.taskId}
      AND d.decision='admitted' AND d.kind='bot' AND r.trigger='bot_message' AND r.status='running'
      AND NOT ('skill_read'=ANY(b."disabledBuiltinTools")) AND incoming.id=${msg.id} AND d.initiator=${handoff.fromBotId} AND d.sent_message=${handoff.returnToMessageId}
      AND strpos(${handoff.text},n.name)>0
      AND EXISTS (SELECT 1 FROM torchling_governance.skill_center_bot_roles(d.org,d.uid,d.space,b.id) live WHERE live.id=k.role_key)
      AND (${!read} OR n.id=${read?.skillId??null} OR n.name=${read?.name??null})
    ORDER BY n.name`;
}
