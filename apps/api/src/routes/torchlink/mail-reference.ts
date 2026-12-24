import { createHash } from "node:crypto";
import type { UntrustedMailRef } from "../../../../../packages/contracts/src/threads/thread-send.js";
import type { Context } from "../torchling-work/model.js";
import { check } from "../torchling-work/model.js";
export async function grantMail(
  ctx: Context,
  threadId: string,
  mailThread: string,
  messageId: string,
  digest: string,
): Promise<UntrustedMailRef> {
  const {
    rows: [row],
  } = await ctx.tx.query<{ ref_id: string; expires_at: Date }>(
    `INSERT INTO torchling_planner.mail_reference_grants(org,space_id,owner_user_id,thread_id,mail_thread,message_id,content_digest)
 SELECT $1,$2,$3,t.id,$5,$6,$7 FROM public.threads t WHERE t.id=$4 AND t."spaceId"=$2 AND t."userId"=$3 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL AND t."botId" IS NOT NULL
 RETURNING ref_id,expires_at`,
    [ctx.org, ctx.spaceId, ctx.userId, threadId, mailThread, messageId, digest],
  );
  check(row, 403);
  return {
    refId: row.ref_id,
    contentDigest: digest,
    expiresAt: row.expires_at.toISOString(),
    source: "external_mail",
    tainted: true,
    scopeRef: createHash("sha256")
      .update(JSON.stringify([ctx.org, ctx.userId, ctx.spaceId, threadId]))
      .digest("hex"),
  };
}
