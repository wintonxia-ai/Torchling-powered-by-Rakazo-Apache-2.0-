import { appendEventInTransaction, createThreadMessageInTransaction, type PrismaClient } from "@rakazo/db";
import type { MessageBlock } from "@rakazo/contracts";

/** Send only the published post's approved-audience briefing, to the recipient's current private thread. */
export async function pushMainBot(prisma: PrismaClient, org: string, actor: string, bot: string, recipient: string, nonce: string, revision: number) {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<{name: string; brief: string; thread: string; space: string; target: string}[]>`
      SELECT b.name,p.brief,t.id AS thread,h.space,h.main_bot AS target
      FROM torchling_governance.public_bot_catalog cw
      JOIN public.spaces shared ON shared.id=cw.space AND shared."organizationId"=cw.org
      JOIN torchling_governance.representative_posts p ON p.bot=${bot}
      JOIN public.bots b ON b.id=p.bot AND cw.bot=b.id AND b."spaceId"=cw.space AND b."userId"=${actor}
      JOIN torchling_governance.workspace_requests w ON w.id=p.request AND w.org=cw.org
        AND w.result_id=p.bot AND w.applicant=${actor} AND w.state='approved'
      JOIN torchling_governance.personal_workspaces h ON h.org=cw.org AND h.uid=${recipient}
      JOIN public.bots target ON target.id=h.main_bot AND target."userId"=h.uid AND target."spaceId"=h.space
      JOIN public.spaces home ON home.id=h.space AND home."organizationId"=cw.org
      JOIN public.threads t ON t."botId"=target.id AND t."spaceId"=h.space AND t."userId"=h.uid
      JOIN public.member sm ON sm."organizationId"=cw.org AND sm."userId"=${actor}
      JOIN public.member rm ON rm."organizationId"=cw.org AND rm."userId"=h.uid
      JOIN public."user" su ON su.id=sm."userId" JOIN public."user" ru ON ru.id=rm."userId"
      JOIN public.space_members owner_seat ON owner_seat."spaceId"=h.space AND owner_seat."userId"=h.uid
      WHERE cw.org=${org} AND p.revision=${revision} AND length(trim(p.brief))>0
        AND b."archivedAt" IS NULL AND target."archivedAt" IS NULL
        AND shared."pausedAt" IS NULL AND shared."deletingAt" IS NULL AND home."pausedAt" IS NULL AND home."deletingAt" IS NULL
        AND sm.role IN ('member','admin','owner') AND rm.role IN ('member','admin','owner')
        AND su."deactivatedAt" IS NULL AND ru."deactivatedAt" IS NULL
        AND (p.recipients IS NULL OR h.uid=ANY(p.recipients) OR h.uid=w.applicant)
        AND NOT EXISTS(SELECT 1 FROM public.space_members others WHERE others."spaceId"=h.space AND others."userId"<>h.uid)
      FOR SHARE OF p,b,w,h,target,sm,rm,su,ru,home,shared,owner_seat`;
    const row=rows[0];
    if (!row) return false;
    const inserted=await tx.$executeRaw`INSERT INTO torchling_governance.main_bot_deliveries(sender,recipient,nonce)
      VALUES(${bot},${recipient},${nonce}::uuid) ON CONFLICT DO NOTHING`;
    if (!inserted) return true;
    const blocks: MessageBlock[]=[{kind:"bot_message_received",fromBotId:bot,fromBotName:row.name,text:row.brief,intent:"fyi"}];
    const message=await createThreadMessageInTransaction(tx,{threadId:row.thread,role:"user",blocks,markUnread:true});
    await appendEventInTransaction(tx,{spaceId:row.space,threadId:row.thread,botId:row.target,type:"thread.message.created",payload:{messageId:message.id,role:"user",blocks}});
    return true;
  });
}
