import { createHash } from "node:crypto";
import { threadTopics, topicCards } from "@rakazo/adapters";
import type { Pool, PrismaClient } from "@rakazo/db";
import { contentEncryptionOf, runAsTenant } from "@rakazo/db";
import { append, bindScope } from "@rakazo/db/stage-a";
import { z } from "zod";
import { content } from "../torchling-work/storage.js";
import type { Lens, Subject } from "./insights.js";
import { audit, cognition } from "./runtime.js";

export const mutation = z.strictObject({
  id: z.string().min(1).max(180),
  excluded: z.boolean(),
  purge: z.literal(true).optional(),
  revision: z.int32().nonnegative(),
});
type Change = z.infer<typeof mutation>;
type Service = {
  resource: string;
  business: string;
  conversation: string | null;
  latest: string | null;
  project: boolean;
  role_name: string;
};
export async function management(pool: Pool, org: string, sid: string, bot: string) {
  return (
    await pool.query<Service>("SELECT * FROM torchling_governance.workbench_service($1,$2,$3)", [
      org,
      sid,
      bot,
    ])
  ).rows[0];
}
export async function exclusions(
  pool: Pool,
  scope: Subject,
  channel: string,
  conversation: string,
) {
  return (
    await pool.query<{
      topic: string;
      revision: number;
      excluded: boolean;
      purged: boolean;
      entries: string[];
    }>(
      `SELECT topic,excluded,revision,entries,purged_at IS NOT NULL AS purged
 FROM torchling_governance.own_workbench_exclusions WHERE org=$1 AND uid=$2 AND bot=$3 AND channel=$4 AND conversation=$5`,
      [scope.org, scope.userId, scope.botId, channel, conversation],
    )
  ).rows;
}
export async function topics(
  pool: Pool,
  db: PrismaClient,
  scope: Subject,
  sid: string,
  channel: "thread" | "supervision" | "service",
  conversation: string | null,
  change?: Change,
) {
  if (!conversation) return change ? null : { topics: [] };
  const { org, userId, spaceId, botId } = scope;
  // Read the generation before the ledger. A simultaneous exclusion makes the
  // compare-and-set fail even when the old cursor and new cursor are equal.
  const thread =
    channel === "thread"
      ? await db.thread.findFirst({
          where: {
            id: conversation,
            ...(change ? { archivedAt: null } : {}),
            userId,
            spaceId,
            botId,
            groupId: null,
            helperBotId: null,
            externalConversationId: null,
          },
          select: {
            historyCompactionGeneration: true,
            historyCompactionSummary: true,
            historyCompactedUpToSeq: true,
            nextMessageSeq: true,
          },
        })
      : null;
  if (channel === "thread" && !thread) return null;
  const boundary = thread
    ? (
        await pool.query<{ generation: number; startSeq: number; nextMessageSeq: number }>(
          `SELECT generation,start_seq AS "startSeq",next_seq AS "nextMessageSeq" FROM torchling_governance.thread_boundary($1,$2,$3,$4,$5)`,
          [org, spaceId, userId, conversation, botId],
        )
      ).rows[0]
    : undefined;
  const seq = new Map<string, number>();
  let overflow = false;
  const marks = await exclusions(pool, scope, channel, conversation);
  const denied = new Set(marks.filter((m) => m.excluded).map((m) => m.topic));
  const purged = new Set(marks.flatMap((m) => (m.purged ? m.entries : [])));
  async function load() {
    if (channel === "thread") {
      const messages = await db.message.findMany({
        where: {
          threadId: conversation ?? "",
          ...(boundary ? { seq: { gte: boundary.startSeq } } : {}),
          thread: {
            userId,
            spaceId,
            botId,
            groupId: null,
            helperBotId: null,
            externalConversationId: null,
          },
        },
        orderBy: { seq: "desc" },
        take: 201,
        select: { id: true, seq: true, role: true, createdAt: true, blocks: true },
      });
      overflow = messages.length > 200;
      for (const row of messages) seq.set(row.id, row.seq);
      return threadTopics(
        messages
          .slice(0, 200)
          .filter((m) => !purged.has(m.id))
          .reverse(),
        denied,
      );
    }
    if (channel === "service") {
      const { rows } = await pool.query<{ id: string; prompt: string; answer: string; at: Date }>(
        `SELECT seq::text AS id,prompt,answer,t.created_at AS at
 FROM torchling_governance.bot_dm d JOIN torchling_governance.bot_dm_turn t ON t.conversation=d.id
 WHERE d.org=$1 AND d.member_id=$2 AND d.bot=$3 AND d.id=$4 AND t.state='done' AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text) ORDER BY seq DESC LIMIT 60`,
        [org, userId, botId, conversation],
      );
      return topicCards(
        rows.reverse().map((r) => ({ ...r, ids: [r.id] })),
        denied,
      );
    }
    const response = await pool.query<{ data: unknown }>(
      "SELECT torchling_governance.workbench_conversation($1,$2,$3,'history') AS data",
      [org, sid, conversation],
    );
    const { turns } = z
      .object({
        turns: z.array(
          z.object({
            id: z.uuid(),
            createdAt: z.string(),
            prompt: z.string(),
            answer: z.string().nullable(),
            state: z.string(),
          }),
        ),
      })
      .parse(response.rows[0]?.data);
    const frames = await Promise.all(
      turns
        .slice(-60)
        .filter((t) => t.state === "done")
        .map(async (t) => {
          const codec = content(
            { org, spaceId, ring: contentEncryptionOf(db)?.ring },
            "workbench_turns",
            t.id,
          );
          return {
            id: t.id,
            at: new Date(t.createdAt),
            prompt: await codec.open("prompt", t.prompt),
            answer: await codec.open("answer", t.answer ?? ""),
            ids: [t.id],
          };
        }),
    );
    return topicCards(frames, denied);
  }
  const cards = (await load()).filter((card) => !card.ids.some((id) => purged.has(id)));
  // Archive whole frames only after grouping. Keep the native summary, cursor and
  // user-managed exclusions independent of this display-only projection.
  const hidden = new Set<string>();
  const archivedMessageIds: string[] = [...purged];
  const references = new Map<string, string>();
  const previous: { id: string; prompt: string; answer: string }[] = [];
  if (thread) {
    const { rows } = await pool.query<{
      topic: string;
      entries: string[];
      reference: string | null;
    }>(
      `SELECT topic,entries,reference FROM torchling_governance.own_workbench_topic_archive
 WHERE org=$1 AND uid=$2 AND space_id=$3 AND bot=$4 AND conversation=$5`,
      [org, userId, spaceId, botId, conversation],
    );
    if (boundary?.generation && !change) {
      const protectedIds = new Set([...purged, ...rows.flatMap((row) => row.entries)]);
      const older = await db.message.findMany({
        where: {
          threadId: conversation,
          seq: { lt: boundary.startSeq },
          thread: {
            userId,
            spaceId,
            botId,
            groupId: null,
            helperBotId: null,
            externalConversationId: null,
          },
        },
        orderBy: { seq: "desc" },
        take: 200,
        select: { id: true, seq: true, role: true, createdAt: true, blocks: true },
      });
      for (const card of threadTopics(
        older.reverse().filter((m) => !protectedIds.has(m.id)),
        denied,
      ).reverse()) {
        previous.push({
          id: card.id,
          prompt: card.prompt.slice(0, 1500),
          answer: card.answer.slice(0, 1800),
        });
      }
    }
    for (const { topic, entries, reference } of rows) {
      // The 200-message window may cut off just the beginning of the oldest frame.
      const card = cards.find((c) => c.id === topic || (overflow && entries.includes(c.id)));
      // The file list can include older pages beyond the 200-message topic window.
      if (
        overflow &&
        !card &&
        reference === null &&
        !cards.some((c) => c.ids.some((id) => entries.includes(id)))
      )
        archivedMessageIds.push(...entries);
      if (!card?.ids.every((id, i) => id === entries[entries.length - card.ids.length + i]))
        continue;
      if (reference === null) {
        hidden.add(card.id);
        archivedMessageIds.push(...entries);
      } else references.set(card.id, reference);
    }
  }
  if (change) {
    const card = cards.find((t) => t.id === change.id);
    if (
      !card ||
      hidden.has(card.id) ||
      (change.purge && (!change.excluded || !denied.has(card.id)))
    )
      return null;
    const apply = async (client: Pick<Pool, "query">) =>
      client.query<{ ok: boolean }>(
        "SELECT torchling_governance.workbench_change_topic($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS ok",
        [
          org,
          sid,
          botId,
          channel === "supervision" ? conversation : null,
          channel,
          conversation,
          card.id,
          card.ids,
          change.excluded,
          change.revision,
          change.purge === true,
        ],
      );
    let ok = false;
    if (thread && thread.historyCompactedUpToSeq != null && thread.historyCompactionSummary) {
      const tx = await pool.connect();
      const through = thread.historyCompactedUpToSeq;
      const target = {
        orgId: org,
        userId,
        spaceId,
        botId,
        channel: "native" as const,
        threadId: conversation,
      };
      try {
        await tx.query("BEGIN");
        await bindScope(tx, target);
        const locked = await tx.query(
          'SELECT 1 FROM public.threads WHERE id=$1 AND "userId"=$2 AND "spaceId"=$3 AND "botId"=$4 AND "historyCompactionGeneration"=$5 AND "historyCompactedUpToSeq"=$6 AND "nextMessageSeq"=$7 FOR UPDATE',
          [
            conversation,
            userId,
            spaceId,
            botId,
            thread.historyCompactionGeneration,
            through,
            thread.nextMessageSeq,
          ],
        );
        if (locked.rowCount === 1 && (await apply(tx)).rows[0]?.ok) {
          const covered = cards.filter((c) => (seq.get(c.ids.at(-1) ?? "") ?? Infinity) <= through);
          const excluded = change.excluded
            ? new Set([...denied, card.id])
            : new Set([...denied].filter((id) => id !== card.id));
          // The old summary may mention removed content. Never replay or log it.
          // Keep the cursor even while every previously covered turn is hidden.
          const summary =
            covered
              .filter((c) => !excluded.has(c.id))
              .map((c) => c.summary)
              .join("\n")
              .slice(-16000) || "此前主题均已移除。";
          const saved = await tx.query(
            'UPDATE public.threads SET "historyCompactionSummary"=$1,"historyCompactedUpToSeq"=$2 WHERE id=$3 AND "historyCompactionGeneration"=$4 AND "historyCompactionSummary" IS NULL',
            [summary, through, conversation, thread.historyCompactionGeneration + 1],
          );
          if (saved.rowCount !== 1) throw Error("摘要边界已变更，请刷新后重试");
          const prior = covered.some((c) => c.id === card.id) ? "compressed" : "active";
          const hash = createHash("sha256").update(thread.historyCompactionSummary).digest("hex");
          await append(
            tx,
            target,
            "topic:" + conversation,
            JSON.stringify([card.id, change.revision]),
            "topic-coverage",
            { id: card.id, rev: String(change.revision + 1), digest: hash },
            JSON.stringify({ through, prior, excluded: change.excluded }),
          );
          ok = true;
        }
        await tx.query("COMMIT");
      } catch (error) {
        await tx.query("ROLLBACK");
        throw error;
      } finally {
        tx.release();
      }
    } else ok = (await apply(pool)).rows[0]?.ok === true;
    return { saved: ok, ...(ok && change.purge ? { removed: card.ids } : {}) };
  }
  const manual = (
    await pool.query<{ mark: string | null }>(
      "SELECT torchling_governance.workbench_manual($1,$2,$3,$4,$5) AS mark",
      [org, sid, botId, conversation, channel],
    )
  ).rows[0]?.mark;
  const source = (
    await pool.query<{ sources: Record<string, "auto" | "manual"> | null }>(
      "SELECT torchling_governance.composer_command($1,$2,NULL,$3::jsonb)->'topicSources' AS sources",
      [sid, botId, JSON.stringify({ action: "context", channel, conversation })],
    )
  ).rows[0]?.sources;
  const manualIndex = cards.findIndex((t) => t.id === manual);
  const through = thread?.historyCompactedUpToSeq ?? null;
  const roll = thread?.historyCompactionSummary?.trim() ?? "";
  const digest = roll ? createHash("sha256").update(roll).digest("hex").slice(0, 12) : null;
  const coverage = cards.map((card, i) => {
    if (card.state === "excluded") return "excluded";
    if (thread) {
      const end = seq.get(card.ids.at(-1) ?? "");
      if (!digest || through == null || end == null || end > through) return "active";
      if (source?.[card.id]) return source[card.id] === "manual" ? "manual" : "compressed";
      return manual && end <= Number(manual) ? "manual" : "compressed";
    }
    if (source?.[card.id]) return source[card.id] === "manual" ? "manual" : "compressed";
    if (
      manual &&
      (manualIndex >= i || (channel === "service" && Number(card.id) <= Number(manual)))
    )
      return "manual";
    return "active";
  });
  return {
    conversationId: conversation,
    ...(thread ? { archivedMessageIds, boundary: boundary && { ...boundary, previous } } : {}),
    rolling: digest
      ? {
          digest,
          through,
          chars: roll.length,
          covered: cards
            .filter((t, i) => coverage[i] === "compressed" && !hidden.has(t.id))
            .map((t) => t.id),
        }
      : null,
    topics: cards
      .map((card) => {
        const ref = references.get(card.id);
        if (!ref) return card;
        const display = (text: string) => text.replaceAll(ref, "〔演练标记已归档〕");
        return {
          ...card,
          prompt: display(card.prompt),
          answer: display(card.answer),
          summary: display(card.summary),
        };
      })
      .map(({ id, ids, at, prompt, answer, summary }, i) => ({
        state: coverage[i],
        compactionSource:
          coverage[i] === "manual" ? "manual" : coverage[i] === "compressed" ? "auto" : null,
        digest: coverage[i] === "compressed" ? digest : undefined,
        id,
        at,
        title: prompt.split(/[：。！？\n]/u)[0]?.slice(0, 30),
        summary: answer.trim().slice(0, 130) || summary,
        count: channel === "thread" ? ids.length : 2,
        points: [prompt.slice(0, 1500), answer.slice(0, 1800)].filter(Boolean),
        revision: marks.find((m) => m.topic === id)?.revision ?? 0,
      }))
      .filter((t) => !hidden.has(t.id))
      .reverse(),
  };
}
export async function serviceContext(
  pool: Pool,
  db: PrismaClient,
  org: string,
  userId: string,
  sid: string,
  bot: string,
  project: string | undefined,
  change?: Change,
) {
  const access = await management(pool, org, sid, bot);
  if (!access || (access.project ? project !== access.resource : !!project)) return null;
  const scope = { org, userId, spaceId: access.resource, botId: bot };
  const cards = await topics(pool, db, scope, sid, "service", access.conversation, change);
  if (!cards) return null;
  const data = change
    ? cards
    : await runAsTenant({ spaceId: scope.spaceId, userId }, async () => {
        const profile = await cognition(db, scope, false, true);
        const lens: Lens = {
          ...access,
          bot,
          title: "",
          owned: false,
          thread_id: null,
          last_turn: null,
          history_size: 0,
        };
        const op = access.latest ? access.conversation + ":" + access.latest : undefined;
        return {
          ...profile,
          ...cards,
          goals: [],
          tasks: [],
          nodes: [],
          label: access.role_name,
          audit: await audit(db, scope, lens, profile, op),
        };
      });
  const fresh = await management(pool, org, sid, bot);
  if (!fresh || fresh.resource !== access.resource || fresh.conversation !== access.conversation)
    return null;
  return { uid: userId, botId: bot, assignmentId: null, spaceId: access.business, data };
}
