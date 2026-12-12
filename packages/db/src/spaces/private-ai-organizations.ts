import { ensureComputerRecord, newComputerKind, resolveDefaultComputerMode } from "../computers/computers.js";
import { storedMessageBlocks } from "../threads/message-blocks.js";
import {randomUUID} from "node:crypto";
import {botTemplateOrigin, ClientError, findBotTemplate} from "@rakazo/core";
import {Prisma,type PrismaClient} from "../database/client.js";
import {createOwnSpace,lockOrganizationSpaces,MAX_SPACES_PER_MEMBER,normalizeSpaceName,SpaceLimitError} from "./spaces.js";

export type AiTeamInput = {
  kind:"evolution"|"coding"|"custom"; name:string; charter:string; requestId:string;
  members:{template:string;name?:string}[];
};
export const evolutionMembers=[{template:"BOT-E01"},{template:"BOT-E02"}];
export const evolutionCharter="根据用户授权的交付证据提出改进，独立评测后交用户决定是否采用。";
type Tx=Prisma.TransactionClient;
/** Repair pre-existing organization members on first use, and provision new members atomically. */
export async function ensureTeamComputers(tx:Tx,org:string,uid:string,space:string) {
  const missing = await tx.$queryRaw<{id:string}[]>`SELECT b.id FROM public.bots b
    JOIN torchling_governance.ai_org_members m ON m.bot=b.id
    JOIN torchling_governance.ai_organizations a ON a.id=m.ai_org AND a.owner_id=b."userId" AND a.space_id=b."spaceId"
    WHERE a.org=${org} AND a.owner_id=${uid} AND a.space_id=${space} AND b."archivedAt" IS NULL
      AND b."computerId" IS NULL ORDER BY b.id FOR UPDATE OF b`;
  if (!missing.length) return;
  const settings = await tx.deploymentSettings.findUnique({where:{id:"default"},select:{computerHost:true}});
  const kind = newComputerKind(process.env.SANDBOX_PROVIDER ?? "docker",settings?.computerHost);
  const mode = resolveDefaultComputerMode();
  for (const {id} of missing) {
    const computer = await ensureComputerRecord(tx,{mode,kind,spaceId:space,userId:uid,botId:id});
    await tx.bot.update({where:{id},data:{computerId:computer.id}});
  }
}

export async function createPrivateAiTeam(tx:Tx,org:string,uid:string,input:AiTeamInput,isDefault=false){
  if (input.members.length < 1 || input.members.length > 16 || !input.charter.trim() || input.charter.length > 4000)
    throw new ClientError("BAD_REQUEST", "请填写组织纲领并选择一至十六名成员");
  await lockOrganizationSpaces(tx,org);
  const [home]=await tx.$queryRaw<{space:string}[]>`SELECT h.space FROM torchling_governance.personal_workspaces h
    JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid
    JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
    WHERE h.org=${org} AND h.uid=${uid} AND m.role IN ('owner','admin','member') FOR SHARE OF m,u`;
  if(!home)throw new ClientError("FORBIDDEN","此账号没有私人空间");
  const [prior]=await tx.$queryRaw<{id:string}[]>`SELECT id FROM torchling_governance.ai_organizations
    WHERE org=${org} AND owner_id=${uid} AND (request_id=${input.requestId}::uuid OR (${isDefault} AND is_default))`;
  if(prior)return prior.id;
  if(await tx.spaceMember.count({where:{organizationId:org,userId:uid}})>=MAX_SPACES_PER_MEMBER)throw new SpaceLimitError();
  if(await tx.space.count({where:{organizationId:org,isDefault:true,deletingAt:{not:null}}}))throw new ClientError("CONFLICT","企业空间正在注销");
  const name=normalizeSpaceName(input.name);
  const space=await createOwnSpace(tx,{organizationId:org,userId:uid,name},true);
  await tx.spaceSettingOverride.create({data:{spaceId:space,userId:uid,setting:"credentials"}});
  const team=randomUUID();
  for(const [index,member] of input.members.entries()){
    const template=findBotTemplate(member.template);
    if(!template?.profile || template.id==="BOT-001")throw new ClientError("BAD_REQUEST","请选择适用于组织的成员模板");
    const role=template.profile.role.id;
    const bot=await tx.bot.create({data:{spaceId:space,userId:uid,name:member.name?.trim()||template.name,
      instructions:template.instructions,description:template.description,color:index===0?"#805ad5":"#0e7490",
      fleetManagement:false,crossSpaceCommunication:false,dailyCheckIns:false,
      thread:{create:{spaceId:space,userId:uid}}},select:{id:true}});
    if(index===0){
      await tx.$executeRaw`INSERT INTO torchling_governance.ai_organizations(id,org,owner_id,space_id,leader,kind,is_default,name,charter,request_id)
        VALUES(${team}::uuid,${org},${uid},${space},${bot.id},${input.kind},${isDefault},${name},${input.charter},${input.requestId}::uuid)`;
      await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
        VALUES(${org},${uid},${space},${bot.id},1,true)`;
    }
    await tx.$executeRaw`INSERT INTO torchling_governance.ai_org_members(ai_org,bot,template_id,template_revision)
      VALUES(${team}::uuid,${bot.id},${template.id},${template.version})`;
    await tx.$executeRaw`INSERT INTO torchling_governance.private_bot_positions(bot,owner_id,space_id,roles,revision)
      VALUES(${bot.id},${uid},${space},ARRAY[${role}]::text[],1)`;
    await tx.agentImport.create({data:{userId:uid,spaceId:space,botId:bot.id,source:"template",
      created:{templateOrigin:botTemplateOrigin(template)!}}});
  }
  await ensureTeamComputers(tx,org,uid,space);
  return team;
}

// Initialize only newly provisioned private homes. Preserve existing profiles and team choices.
export async function ensureCompanyHome(prisma:PrismaClient,org:string,uid:string){
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('company-home/'||${org}||'/'||${uid},0))`;
    const before=await tx.$queryRaw`SELECT 1 FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${uid}` as unknown[];
    const existingBots = before.length ? [] : await tx.bot.findMany({
      where: { userId: uid, space: { organizationId: org } }, select: { id: true },
    });
    await tx.$executeRaw`SELECT torchling_governance.ensure_workspaces(${org},${uid})`;
    if(before.length)return;
    const [home]=await tx.$queryRaw<{space:string;main_bot:string}[]>`SELECT space,main_bot FROM torchling_governance.personal_workspaces WHERE org=${org} AND uid=${uid}`;
    if(!home)return;
    if (!existingBots.some(bot => bot.id === home.main_bot)) {
      const template = findBotTemplate("BOT-001");
      const origin = template && botTemplateOrigin(template);
      if (!template || !origin) throw new Error("缺少 BOT-001 私人主助手模板");
      const user = await tx.user.findUniqueOrThrow({ where: { id: uid }, select: { name: true } });
      await tx.bot.update({ where: { id: home.main_bot }, data: {
        name: user.name.trim() ? "Torchling · " + user.name.trim() : "我的 Torchling",
        instructions: template.instructions, description: template.description,
      } });
      await tx.agentImport.create({ data: {
        userId: uid, spaceId: home.space, botId: home.main_bot,
        source: "template", created: { templateOrigin: origin },
      } });
    }
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_coordinators(org,owner_id,space_id,bot,revision,active)
      VALUES(${org},${uid},${home.space},${home.main_bot},1,true) ON CONFLICT DO NOTHING`;
    await createPrivateAiTeam(tx,org,uid,{kind:"evolution",name:"我的进化组织",charter:evolutionCharter,
      requestId:randomUUID(),members:evolutionMembers},true);
  });
}

/** Only a persisted direct message written by the owner to the active leader can confirm a draft. */
export async function confirmAiCharter(db:PrismaClient,actor:{userId:string;spaceId:string},org:string,bot:string,thread:string,nonce:string,draft:string){
  return db.$transaction(async tx=>{
    const message=await tx.message.findFirst({where:{threadId:thread,clientNonce:nonce,role:"user",authorUserId:actor.userId,
      thread:{botId:bot,spaceId:actor.spaceId,userId:actor.userId,groupId:null,externalConversationId:null}}});
    if(!message)return false;
    const blocks=storedMessageBlocks(message);
    if(blocks.length!==1 || blocks[0]?.kind!=="text" || blocks[0].text.trim()!=="确认组织纲领 "+draft)return false;
    const [approved]=await tx.$queryRaw<{id:string}[]>`WITH applied AS (
      UPDATE torchling_governance.ai_organizations a SET charter=d.charter,revision=a.revision+1
      FROM torchling_governance.ai_org_changes d,torchling_governance.workflow_coordinators w,public.member m
      WHERE d.id=${draft}::uuid AND d.ai_org=a.id AND d.author=${actor.userId} AND d.base_revision=a.revision
      AND d.approved_message IS NULL AND a.org=${org} AND a.owner_id=d.author AND a.space_id=${actor.spaceId}
      AND a.leader=${bot} AND w.org=a.org AND w.owner_id=a.owner_id AND w.space_id=a.space_id AND w.bot=a.leader AND w.active
      AND m."organizationId"=a.org AND m."userId"=a.owner_id AND d.created_at<=${message.createdAt} RETURNING d.id)
      UPDATE torchling_governance.ai_org_changes d SET approved_at=now(),approved_message=${message.id}
      FROM applied WHERE applied.id=d.id RETURNING d.id`;
    if (approved) return true;
    const [replay]=await tx.$queryRaw<unknown[]>`SELECT 1 FROM torchling_governance.ai_org_changes WHERE id=${draft}::uuid AND approved_message=${message.id} AND author=${actor.userId}`;
    return !!replay;
  });
}
