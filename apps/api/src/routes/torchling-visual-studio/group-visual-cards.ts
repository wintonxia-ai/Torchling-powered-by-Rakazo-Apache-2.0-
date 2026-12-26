import { randomUUID } from "node:crypto";
import type { VisualCard } from "@rakazo/contracts/visual-studio";
import type { PoolClient, PrismaClient } from "@rakazo/db";
import { changeMessageBlocks, contentEncryptionOf } from "@rakazo/db";
import type { StoredVisualSession, VisualStoreScope } from "@rakazo/db/visual-studio";
import { VisualSessionStore } from "@rakazo/db/visual-studio";
import type { Context, Group } from "../torchling-groups/model.js";
import type { Access } from "./rbac.js";
import { visualCard } from "./sanitizer.js";

const activated = new Set<string>();
export function enableGroupVisualCards(orgId: string) {
  activated.add(orgId);
}
export async function groupVisualCards(ctx: Context, g: Group, ids: string[]) {
  const cards = new Map<string, VisualCard>();
  if (!activated.has(ctx.org) || !ids.length || g.dissolved_at) return cards;
  const actor = { orgId: ctx.org, userId: ctx.userId, spaceId: ctx.spaceId };
  await ctx.tx.query(
    `SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),
 set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true),set_config('app.visual_cleanup_sha256','',true)`,
    [ctx.org, ctx.spaceId, ctx.userId],
  );
  const active = await ctx.tx.query(
    `SELECT 1 FROM torchling_governance.group_participants
 WHERE org=$1 AND space_id=$2 AND group_id=$3 AND kind='human' AND subject_id=$4 AND member_key=$5
 AND left_at IS NULL AND revoked_at IS NULL
 AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE`,
    [ctx.org, ctx.spaceId, g.group_id, ctx.userId, ctx.key],
  );
  if (!active.rowCount) return cards;
  const rows = await new VisualSessionStore(ctx.tx, actor).findByCardMessageIds(g.group_id, ids);
  for (const [id, row] of rows)
    if (row.status !== "voided" && row.groupId === g.group_id) cards.set(id, visualCard(row));
  return cards;
}

export async function writeCard(
  tx: PoolClient,
  prisma: PrismaClient,
  actor: VisualStoreScope,
  access: Access,
  session: StoredVisualSession,
  create = false,
) {
  if (access.group) {
    await tx.query("SELECT pg_notify('a_live',$1)", [access.group.g.thread_id]);
    return;
  }
  const { threadId, cardMessageId: id, boundBotId: botId } = session;
  const { spaceId, userId } = actor;
  if (!threadId) throw new Error("Missing visual thread");
  const {
    rows: [seq],
  } = await tx.query<{ event: number; message: number }>(
    `UPDATE public.threads
 SET "nextEventSeq"="nextEventSeq"+1,"nextMessageSeq"="nextMessageSeq"+$5
 WHERE id=$1 AND "spaceId"=$2 AND "userId"=$3 AND "botId"=$4
 RETURNING "nextEventSeq"-1 AS event,"nextMessageSeq"-1 AS message`,
    [threadId, spaceId, userId, botId, create ? 1 : 0],
  );
  if (!seq) throw new Error("Visual thread unavailable");
  const encryption = contentEncryptionOf(prisma);
  const block = { kind: "visual_studio_card" as const, ...visualCard(session) };
  let blocks: unknown = [block];
  if (!create) {
    const { rows } = await tx.query<{ id: string; threadId: string; blocks: unknown }>(
      `SELECT id,"threadId",blocks FROM public.messages
 WHERE id=$1 AND "threadId"=$2 AND "botId"=$3 AND role='bot' FOR UPDATE`,
      [id, threadId, botId],
    );
    await encryption?.openRows("Message", rows);
    const changed =
      rows[0] &&
      changeMessageBlocks(rows[0], (b) =>
        b.kind === "visual_studio_card" && b.sessionId === session.sessionId ? block : b,
      );
    if (!changed) throw new Error("Visual card unavailable");
    blocks = changed.stored;
  }
  const plain = { id, threadId, blocks, searchTokens: [] as number[] };
  const stored = (await encryption?.sealRow("Message", plain)) ?? plain;
  if (create) {
    await tx.query(
      `INSERT INTO public.messages(id,"threadId","botId",seq,role,blocks,"searchTokens") VALUES($1,$2,$3,$4,'bot',$5::jsonb,$6::int[])`,
      [id, threadId, botId, seq.message, JSON.stringify(stored.blocks), stored.searchTokens],
    );
  } else {
    await tx.query(
      `UPDATE public.messages SET blocks=$3::jsonb,"searchTokens"=$4::int[] WHERE id=$1 AND "threadId"=$2`,
      [id, threadId, JSON.stringify(stored.blocks), stored.searchTokens],
    );
  }
  const event = {
    id: randomUUID(),
    spaceId,
    threadId,
    botId,
    payload: { messageId: id, role: "bot", blocks },
  };
  const sealed = (await encryption?.sealRow("Event", event)) ?? event;
  await tx.query(
    `INSERT INTO public.events(id,"spaceId","threadId","botId",seq,type,payload) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
    [
      event.id,
      spaceId,
      threadId,
      botId,
      seq.event,
      create ? "thread.message.created" : "thread.message.updated",
      JSON.stringify(sealed.payload),
    ],
  );
  return { threadId, seq: seq.event };
}
