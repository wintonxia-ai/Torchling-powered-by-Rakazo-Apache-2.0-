import { randomUUID } from "node:crypto";
import type { Scope } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { contentEncryptionOf } from "@rakazo/db";
import { runtimeDigest } from "@rakazo/db/stage-a/runtime";
import { content } from "../../routes/torchling-work/storage.js";

type ClaimTx = Pick<PrismaClient, "$queryRaw" | "$executeRaw">;

// Resolve every existing link before testing eligibility. Archived, reassigned or
// ambiguous work must never turn into a new direct-chat authorization.
export async function chatWork(
  tx: ClaimTx,
  prisma: PrismaClient,
  s: Scope,
  messageId: string,
  required?: string,
) {
  const { orgId: org, spaceId, userId, botId, threadId } = s;
  const key = runtimeDigest({
    domain: "torchling/chat-work/v1",
    org,
    spaceId,
    userId,
    botId,
    threadId,
  });
  await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
  const links = await tx.$queryRaw<{ id: string; valid: boolean }[]>`
 WITH links AS (
 SELECT g.work_id AS id, (r."botId"=g.bot_id AND g.bot_id=${botId} AND r."userId"=g.granted_by AND g.granted_by=${userId}) AS authorized FROM torchling_governance.work_run_grants g
 JOIN public.runs r ON (r.id,r."taskId",r."spaceId")=(g.run_id,g.task_id,g.space_id)
 WHERE g.org=${org} AND g.space_id=${spaceId} AND r."threadId"=${threadId}
 UNION SELECT id,true AS authorized FROM torchling_governance.work_orders WHERE org=${org} AND space_id=${spaceId} AND thread_id=${threadId})
 SELECT l.id, (l.authorized AND w.lead_bot_id=${botId} AND w.creator_id=${userId} AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL) AS valid
 FROM links l LEFT JOIN torchling_governance.work_orders w ON w.org=${org} AND w.space_id=${spaceId} AND w.id=l.id LIMIT 2`;
  if (links.length === 1 && links[0]?.valid && (!required || links[0].id === required))
    return links[0].id;
  if (links.length || required)
    throw new ClientError("CONFLICT", "当前会话未关联唯一可执行的授权工作单");
  // Use a real order as the FK and writer lock. A local chat grants no
  // delegated delivery rights, so it creates no work_run_grants.
  const id = randomUUID(),
    request = randomUUID();
  const { seal } = content(
    { org, spaceId, ring: contentEncryptionOf(prisma)?.ring },
    "work_orders",
    id,
  );
  const [title, objective, scope, deliverable, criteria] = await Promise.all([
    seal("title", "本机直聊"),
    seal("objective", "执行本会话中用户发起的本机请求"),
    seal("scope", "已确认的本机绑定"),
    seal("deliverable", "本机执行回复"),
    seal("criteria", "由发起人核对执行结果"),
  ]);
  const digest = runtimeDigest({ key, messageId, request });
  const created = await tx.$executeRaw`INSERT INTO torchling_governance.work_orders
 (id,org,space_id,creator_id,creator_name,confirm_id,preview_revision,preview_digest,default_bot_id,command_hash,thread_id,message_id,title,objective,scope,deliverable,criteria,lead_bot_id,lead_bot_name,reviewer_id,reviewer_name)
 SELECT ${id}::uuid,${org},${spaceId},u.id,u.name,${request}::uuid,1,${key},b.id,${digest},${threadId},${messageId},${title},${objective},${scope},${deliverable},${criteria},b.id,b.name,u.id,u.name
 FROM public.bots b JOIN public."user" u ON b."userId"=u.id
 WHERE b.id=${botId} AND u.id=${userId} AND b."spaceId"=${spaceId} AND u."deactivatedAt" IS NULL AND b."archivedAt" IS NULL`;
  if (created !== 1) throw Error("invalid chat actor");
  const audited =
    await tx.$executeRaw`INSERT INTO torchling_governance.work_events(org,space_id,work_id,revision,request_id,command_hash,actor_id,actor_name,action,state,reviewer_id,reviewer_name)
 SELECT org,space_id,id,revision,confirm_id,command_hash,creator_id,creator_name,'create',state,reviewer_id,reviewer_name FROM torchling_governance.work_orders
 WHERE id=${id}::uuid AND org=${org} AND space_id=${spaceId} AND creator_id=${userId}`;
  if (audited !== 1) throw Error("missing chat audit");
  return id;
}
