import { readOnlyNode } from "@rakazo/contracts/public-ledger";
import { ClientError } from "@rakazo/core";
import { z } from "zod";
import { isWave5 } from "./access.js";
import { createOrder, orderCreate, orderPreview, prepare } from "./creation.js";
import type { Context } from "./model.js";
import { check, parse, uuid } from "./model.js";

export const contractInput = z.strictObject({
  botId: z.string().min(1).max(160),
  draftId: uuid,
  requestId: uuid,
  leadBotId: z.string().min(1).max(160),
  reviewerId: z.string().min(1).max(160),
  criteria: z.string().trim().min(1).max(4000),
});
export async function contractReview(ctx: Context, data: z.infer<typeof contractInput>) {
  check(isWave5(ctx) && "sessionId" in ctx && typeof ctx.sessionId === "string", 403);
  const sid = ctx.sessionId;
  const { botId, draftId, leadBotId, reviewerId, requestId, criteria } = data;
  const call = async (action: string, workId?: string) =>
    (
      await ctx.tx.query<{ item: unknown }>(
        "SELECT torchling_governance.post_ledger_write($1,$2,$3,$4::jsonb,$5) AS item",
        [ctx.org, botId, action, JSON.stringify({ draftId, requestId, workId }), sid],
      )
    ).rows[0]?.item;
  const draft = z
    .object({
      fileName: z.string(),
      contentSha256: z.string(),
      requestId: uuid.nullable(),
      workId: uuid.nullable(),
    })
    .parse(await call("draft"));
  if (draft.workId) {
    check(draft.requestId === requestId);
    return { workId: draft.workId, replayed: true };
  }
  if (
    (
      await ctx.tx.query(
        "SELECT torchling_governance.public_workflow_node($1,$2::jsonb) AS blocked",
        [ctx.org, JSON.stringify([{ botId: leadBotId }])],
      )
    ).rows[0]?.blocked
  )
    throw new ClientError("FORBIDDEN", readOnlyNode);
  const preview = await prepare(
    ctx,
    parse(orderPreview, {
      confirmId: requestId,
      previewRevision: null,
      spaceId: ctx.spaceId,
      source: null,
      title: `合同定稿验收 ${draft.fileName}`,
      objective: `核验合同草稿 ${draftId}`,
      scope: `核对合同版本 SHA-256 ${draft.contentSha256}`,
      deliverable: "提交条款核对清单、验收意见和证据",
      criteria,
      leadBotId,
      reviewerId,
    }),
  );
  const created = await createOrder(
    ctx,
    parse(orderCreate, {
      confirmId: requestId,
      previewRevision: preview.previewRevision,
      previewDigest: preview.previewDigest,
      draft: preview.draft,
      reassignmentDigest: preview.requiresReassignment ? preview.previewDigest : null,
    }),
  );
  await call("review", created.workId);
  return { workId: created.workId, replayed: false };
}
