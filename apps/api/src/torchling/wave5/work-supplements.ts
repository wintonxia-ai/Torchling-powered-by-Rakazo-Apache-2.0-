import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Wave5Origin } from "../../../../../packages/contracts/src/torchling-wave5-work.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash, uuid } from "../../routes/torchling-work/model.js";
import { content, loadOrderReadOnly } from "../../routes/torchling-work/storage.js";
import { taskGate } from "./object-grants.js";
import { mappedBot } from "./work-dynamic-cards.js";
export const supplementSchema = z.strictObject({
  requestId: uuid,
  expectedRevision: z.int32().positive(),
  threadId: z.string().min(1).max(160),
  messageId: z.string().min(1).max(160).optional(),
  diffSummary: z.string().trim().min(1).max(8000),
  linkManual: z.boolean().optional(),
});
export async function supplements(ctx: Context, id: string) {
  const { rows } = await ctx.tx.query<{
    id: string;
    supplement_version: number;
    diff_summary: string;
    created_at: Date;
  }>(
    `SELECT id,supplement_version,diff_summary,created_at FROM torchling_governance.a_w5_work_supplements
 WHERE org=$1 AND space_id=$2 AND object_type='task' AND object_id=$3 ORDER BY supplement_version`,
    [ctx.org, ctx.spaceId, id],
  );
  return Promise.all(
    rows.map(async (r) => ({
      supplementVersion: r.supplement_version,
      createdAt: r.created_at,
      diffSummary: await content(ctx, "a_w5_work_supplements", r.id).open(
        "diff_summary",
        r.diff_summary,
      ),
    })),
  );
}
export async function appendSupplement(
  ctx: Context,
  id: string,
  s: z.infer<typeof supplementSchema>,
) {
  await taskGate(ctx, id);
  const { org, spaceId, tx, userId } = ctx;
  const item = await loadOrderReadOnly(ctx, id);
  const args = [org, spaceId, id];
  const {
    rows: [w],
  } = await tx.query<{
    revision: number;
    origin_kind: Wave5Origin;
    origin_thread_id: string | null;
    manual_thread_link_id: string | null;
    origin_message_id: string | null;
  }>(
    `SELECT w.revision,e.origin_kind,e.origin_thread_id,e.manual_thread_link_id,e.origin_message_id
 FROM torchling_governance.work_orders w JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=w.id
 WHERE w.org=$1 AND w.space_id=$2 AND w.id=$3 AND (w.creator_id=$4 OR EXISTS(
 SELECT FROM torchling_governance.a_w5_object_grants g WHERE g.org=w.org AND g.space_id=w.space_id AND g.object_id=w.id AND g.object_type='task'
 AND g.grantee_user_id=$4 AND g.permission='work_supplement' AND g.revoked_at IS NULL)) FOR UPDATE OF w`,
    [...args, userId],
  );
  check(w, 403);
  const manual = w.origin_kind === "manual";
  const thread = w.origin_thread_id ?? w.manual_thread_link_id;
  check(thread ? thread === s.threadId : manual && s.linkManual && item.creator_id === userId, 403);
  const message = s.messageId ?? w.origin_message_id;
  check(
    message &&
      (await mappedBot(ctx, {
        kind: manual ? "messaging" : w.origin_kind,
        source: { threadId: s.threadId, messageId: message },
        bot: item.lead_bot_id,
      })),
    404,
  );
  const digest = hash(id, userId, s);
  const {
    rows: [prior],
  } = await tx.query<{ supplement_version: number; authoritative_body_digest: string }>(
    `SELECT supplement_version,authoritative_body_digest FROM torchling_governance.a_w5_work_supplements
 WHERE org=$1 AND space_id=$2 AND object_type='task' AND object_id=$3 AND request_id=$4`,
    [...args, s.requestId],
  );
  if (prior) {
    check(prior.authoritative_body_digest === digest);
    return { ok: true, supplementVersion: prior.supplement_version, replayed: true };
  }
  check(w.revision === s.expectedRevision);
  if (!thread)
    check(
      (
        await tx.query(
          `UPDATE torchling_governance.a_w5_work_extensions SET manual_thread_link_id=$4,manual_linked_at=now()
 WHERE org=$1 AND space_id=$2 AND work_id=$3 AND manual_thread_link_id IS NULL`,
          [...args, s.threadId],
        )
      ).rowCount === 1,
    );
  const sid = randomUUID();
  const {
    rows: [saved],
  } = await tx.query<{ supplement_version: number }>(
    `INSERT INTO torchling_governance.a_w5_work_supplements
 (id,org,space_id,object_type,object_id,supplement_version,object_revision,origin_channel,origin_thread_id,origin_message_id,diff_summary,authoritative_body_digest,actor_id,request_id)
 SELECT $4,$1,$2,'task',$3,coalesce(max(supplement_version),0)+1,$5,$6,$7,$8,$9,$10,$11,$12 FROM torchling_governance.a_w5_work_supplements
 WHERE org=$1 AND space_id=$2 AND object_type='task' AND object_id=$3 RETURNING supplement_version`,
    [
      ...args,
      sid,
      w.revision,
      w.origin_kind,
      s.threadId,
      message,
      await content(ctx, "a_w5_work_supplements", sid).seal("diff_summary", s.diffSummary),
      digest,
      userId,
      s.requestId,
    ],
  );
  check(saved);
  return { ok: true, supplementVersion: saved.supplement_version, replayed: false };
}
