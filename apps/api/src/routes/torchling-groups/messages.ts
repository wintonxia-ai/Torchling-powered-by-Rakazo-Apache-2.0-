import { createHash, randomUUID } from "node:crypto";
import type { DocActor } from "@rakazo/db/doc-engine";
import { groupCards } from "../../torchling/wave5/group-intake-bridge.js";
import { groupLinks } from "../torchling-documents/resumable-uploads.js";
import { groupVisualCards } from "../torchling-visual-studio/group-visual-cards.js";
import { waveOrg } from "../torchling-work/access.js";
import { bodyCodec } from "./codec.js";
import { enqueue } from "./discussion.js";
import { fenceGroup } from "./members.js";
import type { Context, Cursor, Group, Page, Send } from "./model.js";
import { botMentionLimit, check, ok } from "./model.js";
import { roster } from "./reads.js";
import { bump, member } from "./store.js";

export async function send(ctx: Context, g: Group, data: Send, systemMeeting = false) {
  check(!ctx.aiOrganization, 403);
  check(!g.dissolved_at, 403);
  const sender = await member(ctx, g);
  const { tx, org, spaceId, userId } = ctx;
  const digest = createHash("sha256")
    .update(
      JSON.stringify(
        data.replyTo ? [data.body, data.mentions, data.replyTo] : [data.body, data.mentions],
      ),
    )
    .digest("hex");
  const {
    rows: [previous],
  } = await tx.query<{ digest: string; message_id: string; seq: number; author_period: string }>(
    `SELECT digest,message_id,seq,author_period FROM torchling_governance.group_readable_messages
     WHERE group_id=$1 AND author_id=$2 AND request_id=$3`,
    [g.group_id, userId, data.requestId],
  );
  if (previous) {
    check(previous.author_period === sender.participant_id && previous.digest === digest);
    return {
      threadId: g.thread_id,
      messageId: previous.message_id,
      seq: previous.seq,
      replayed: true,
    };
  }
  let botIds: string[] = [];
  if (data.mentions.length) {
    const people = await roster(ctx, g);
    const targets = new Set(people.map((m) => m.participantId));
    botIds = people
      .filter(
        (p) => p.kind === "bot" && data.mentions.some((m) => m.participantId === p.participantId),
      )
      .map((p) => p.participantId);
    check(botIds.length <= botMentionLimit(ctx), 400);
    if (botIds.length) check(!g.bots_paused && !g.management_frozen, 403);
    check(
      data.mentions.every((m) => targets.has(m.participantId)),
      404,
    );
  }
  if (data.replyTo) {
    const quoted = await tx.query(
      "SELECT 1 FROM torchling_governance.group_readable_messages WHERE group_id=$1 AND message_id=$2",
      [g.group_id, data.replyTo],
    );
    check(quoted.rowCount, 404);
  }
  const messageId = `tlm_${systemMeeting ? data.requestId : randomUUID()}`;
  const sealed = await bodyCodec(ctx, g, messageId).seal(data.body);
  const {
    rows: [slot],
  } = await tx.query<{ seq: number }>(
    `UPDATE torchling_governance.group_conversations SET next_seq=next_seq+1
     WHERE group_id=$1 AND next_seq=$2 RETURNING next_seq-1 AS seq`,
    [g.group_id, g.next_seq],
  );
  check(slot && slot.seq === g.next_seq);
  await tx.query(
    `INSERT INTO torchling_governance.group_messages
       (org,space_id,group_id,message_id,seq,author_period,author_id,request_id,digest,body,reply_to)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      org,
      spaceId,
      g.group_id,
      messageId,
      slot.seq,
      sender.participant_id,
      userId,
      data.requestId,
      digest,
      sealed,
      data.replyTo ?? null,
    ],
  );
  if (data.mentions.length) {
    await tx.query(
      `INSERT INTO torchling_governance.group_mentions
       (org,space_id,group_id,message_id,participant_id,intent)
       SELECT $1,$2,$3,$4,m.pid,m.intent FROM unnest($5::uuid[],$6::text[]) AS m(pid,intent)`,
      [
        org,
        spaceId,
        g.group_id,
        messageId,
        data.mentions.map((m) => m.participantId),
        data.mentions.map((m) => m.intent),
      ],
    );
  }
  await enqueue(ctx, g, messageId, botIds);
  return { threadId: g.thread_id, messageId, seq: slot.seq, replayed: false };
}

function fileMeta(v?: { mime: string; size: number; docId: string; revisionId: string }) {
  if (!v) return;
  const { mime, size, docId, revisionId } = v;
  return { mime, size, docId, revisionId };
}
type MessageRow = {
  replies?: {
    id: string;
    name: string;
    body: string | null;
    state: string;
    participant: string;
    generation: string;
    failureCode: string | null;
    pauseVersion: string;
  }[];
  file_mime: string | null;
  file_size: number;
  message_id: string;
  seq: number;
  created_at: Date;
  body: string;
  author_id: string;
  display_name: string;
  reply_to: string | null;
  quoted: string | null;
  can_revoke: boolean;
  kind: "human" | "bot";
};
type MentionRow = { message_id: string; participant_id: string; intent: "mention" | "consult" };

export async function messages(
  ctx: Context,
  g: Group,
  page: Page,
  messageId: string | null = null,
  actor?: DocActor,
) {
  const { tx } = ctx;
  const { rows } = await tx.query<MessageRow>(
    `SELECT m.message_id,m.seq,f.mime AS file_mime,octet_length(f.bytes) AS file_size,m.created_at,m.body,m.author_id,p.display_name,p.kind,m.reply_to,q.body AS quoted,
      (SELECT json_agg(json_build_object(
          'id',bot.subject_id,'name',bot.display_name,'participant',bot.participant_id,
          'generation',extract(epoch from r.created_at)::text,'failureCode',r.failure_code,
          'pauseVersion',r.pause_version::text,'body',r.body,
          'state',CASE WHEN r.state IN ('queued','running') AND r.created_at<now()-interval '1 minute'
            THEN 'failed' ELSE r.state END) ORDER BY bot.participant_id)
       FROM torchling_discussion.replies r JOIN torchling_governance.group_participants bot ON bot.participant_id=r.bot_participant_id AND bot.group_id=r.group_id
       WHERE r.group_id=m.group_id AND r.source_message_id=m.message_id AND r.state<>'discarded') AS replies,
       EXISTS(SELECT 1 FROM torchling_governance.group_participants mine
          WHERE mine.group_id=m.group_id AND mine.kind='human' AND mine.subject_id=$7 AND mine.member_key=$8
            AND mine.left_at IS NULL AND mine.revoked_at IS NULL
            AND torchling_governance.project_group_period_valid(mine.org,mine.space_id,mine.subject_id,mine.joined_at) IS TRUE
            AND (mine.role='owner' OR (mine.role='admin' AND NOT $9))) AS can_revoke
     FROM torchling_governance.group_readable_messages m
     LEFT JOIN torchling_governance.visible_group_files f ON f.group_id=m.group_id AND f.message_id=m.message_id
     JOIN torchling_governance.group_participants p ON p.participant_id=m.author_period AND p.group_id=m.group_id
     LEFT JOIN torchling_governance.group_readable_messages q ON q.group_id=m.group_id AND q.message_id=m.reply_to
     WHERE m.group_id=$1 AND m.org=$5 AND m.space_id=$6 AND ($2::int IS NULL OR m.seq<$2)
       AND ($3::text IS NULL OR m.message_id=$3) AND ($10::int IS NULL OR m.seq>$10)
     ORDER BY m.seq DESC LIMIT $4`,
    [
      g.group_id,
      page.beforeSeq ?? null,
      messageId,
      page.limit + 1,
      ctx.org,
      ctx.spaceId,
      ctx.userId,
      ctx.key,
      g.management_frozen,
      page.afterSeq ?? null,
    ],
  );
  if (!rows.length) {
    check(!messageId, 404);
    const visible = await tx.query(
      `SELECT 1 FROM torchling_governance.group_participants p
       WHERE p.group_id=$1 AND p.kind='human' AND p.subject_id=$2 AND p.member_key=$3
         AND torchling_governance.project_group_period_valid(p.org,p.space_id,p.subject_id,p.joined_at) IS TRUE
         AND p.revoked_at IS NULL AND (p.left_at IS NULL OR EXISTS (
           SELECT 1 FROM torchling_governance.group_readable_messages m WHERE m.group_id=$1))
       LIMIT 1`,
      [g.group_id, ctx.userId, ctx.key],
    );
    check(visible.rowCount, 404);
    return { items: [], nextBeforeSeq: null };
  }
  const visible = rows.slice(0, page.limit).reverse();
  const { rows: mentions } = await tx.query<MentionRow>(
    `SELECT message_id,participant_id,intent FROM torchling_governance.group_mentions
     WHERE group_id=$1 AND message_id=ANY($2::text[]) ORDER BY message_id,participant_id`,
    [g.group_id, visible.map((m) => m.message_id)],
  );
  const links = actor
    ? await groupLinks(
        ctx,
        g,
        actor,
        visible.map((m) => m.message_id),
      )
    : undefined;
  const cards = waveOrg(ctx.org)
    ? await groupCards(
        ctx,
        g.thread_id,
        visible.map((m) => m.message_id),
      )
    : null;
  const visualCards = await groupVisualCards(
    ctx,
    g,
    visible.map((m) => m.message_id),
  );
  const items = await Promise.all(
    visible.map(async (m) => ({
      threadId: g.thread_id,
      messageId: m.message_id,
      ...(visualCards.has(m.message_id) ? { visualCard: visualCards.get(m.message_id) } : {}),
      ...(cards?.has(m.message_id) ? { workCard: cards.get(m.message_id) } : {}),
      seq: m.seq,
      createdAt: m.created_at.toISOString(),
      body: await bodyCodec(ctx, g, m.message_id).open(m.body),
      author: /^tlm_1080[0-9a-f]{4}-[0-9a-f]{4}-8/.test(m.message_id)
        ? { id: m.author_id, name: "在线会议", kind: "system" as const }
        : { id: m.author_id, name: m.display_name, kind: m.kind },
      mine: m.author_id === ctx.userId,
      file:
        fileMeta(links?.get(m.message_id)) ??
        (m.file_mime ? { mime: m.file_mime, size: m.file_size } : undefined),
      canRevoke: !ctx.aiOrganization && m.can_revoke,
      ...(m.replies
        ? {
            replies: await Promise.all(
              m.replies.map(async (r) => ({
                id: r.id,
                name: r.name,
                state: r.state,
                ...(r.state === "failed"
                  ? {
                      failureCode: r.failureCode,
                      ...(!ctx.aiOrganization &&
                      m.author_id === ctx.userId &&
                      r.pauseVersion === (g.pause_version ?? "0") &&
                      !g.bots_paused &&
                      !g.management_frozen
                        ? { retry: { participantId: r.participant, generation: r.generation } }
                        : {}),
                    }
                  : {}),
                body: r.body
                  ? await bodyCodec(ctx, g, `${m.message_id}/${r.participant}`).open(r.body)
                  : null,
              })),
            ),
          }
        : {}),
      ...(m.reply_to
        ? {
            replyTo: m.reply_to,
            quote: m.quoted
              ? (await bodyCodec(ctx, g, m.reply_to).open(m.quoted)).slice(0, 120)
              : null,
          }
        : {}),
      mentions: mentions
        .filter((v) => v.message_id === m.message_id)
        .map((v) => ({ participantId: v.participant_id, intent: v.intent })),
    })),
  );
  if (messageId) return items[0];
  // Sequence is unique per group. The oldest returned row is the exclusive
  // boundary, including when multiple messages share a timestamp.
  const nextBeforeSeq = rows.length > page.limit ? visible[0]!.seq : null;
  const term = page.q?.toLocaleLowerCase();
  if (term) {
    return {
      items: items.flatMap(({ body, messageId, createdAt }) => {
        const offset = body.toLocaleLowerCase().indexOf(term);
        return offset < 0
          ? []
          : [
              {
                messageId,
                createdAt,
                body: body.slice(Math.max(0, offset - 18), offset + term.length + 36),
              },
            ];
      }),
      nextBeforeSeq,
    };
  }
  return { items, nextBeforeSeq };
}

export async function cursor(ctx: Context, g: Group, data: Cursor) {
  const me = await member(ctx, g);
  if (data.readSeq !== undefined && data.readSeq >= 0) {
    const readable = await ctx.tx.query(
      `SELECT 1 FROM torchling_governance.group_readable_messages m
       JOIN torchling_governance.group_participants p ON p.group_id=m.group_id AND p.participant_id=$3
       WHERE m.group_id=$1 AND m.seq=$2 AND m.seq>=p.visible_from`,
      [g.group_id, data.readSeq, me.participant_id],
    );
    check(readable.rowCount, 404);
  }
  const {
    rows: [result],
  } = await ctx.tx.query<{ readSeq: number; pinned: boolean; muted: boolean }>(
    `UPDATE torchling_governance.group_participants
     SET read_seq=greatest(read_seq,$3::int),pinned=coalesce($4,pinned),muted=coalesce($5,muted)
     WHERE group_id=$1 AND participant_id=$2 AND left_at IS NULL AND revoked_at IS NULL
       AND torchling_governance.project_group_period_valid(org,space_id,subject_id,joined_at) IS TRUE
     RETURNING read_seq AS "readSeq",pinned,muted`,
    [g.group_id, me.participant_id, data.readSeq ?? -1, data.pinned ?? null, data.muted ?? null],
  );
  check(result);
  return result;
}

export async function revokeMessage(ctx: Context, g: Group, id: string) {
  const actor = await member(ctx, g);
  check(actor.role === "owner" || (actor.role === "admin" && g.management_frozen === false), 403);
  const readable = await ctx.tx.query(
    "SELECT 1 FROM torchling_governance.group_readable_messages WHERE group_id=$1 AND message_id=$2",
    [g.group_id, id],
  );
  check(readable.rowCount, 404);
  const result = await ctx.tx.query(
    `UPDATE torchling_governance.group_messages SET revoked_at=clock_timestamp(),revoked_by=$3
     WHERE group_id=$1 AND message_id=$2 AND revoked_at IS NULL`,
    [g.group_id, id, ctx.userId],
  );
  check(result.rowCount, 404);
  await fenceGroup(ctx, g, ctx.userId);
  await bump(ctx, g);
  return ok;
}
