import type { PrismaClient } from "@rakazo/db";
import { storedMessageBlocks } from "@rakazo/db";
import type { Target } from "./index.js";
import type { Subject } from "./insights.js";
import { workLinks } from "./work-links.js";

type Message = {
  id: string;
  botId: string | null;
  threadId: string;
  replyToMessageId: string | null;
  createdAt: Date;
  blocks: unknown;
  role: string;
};
type Receipt = {
  sent_message: string;
  result_message: string | null;
  role_name: string | null;
  status: string | null;
  initiator: string;
  executor: string;
};
type Actor = { id: string; name: string; label: string; color: string; avatarSet: string };
export function pairMessages(
  messages: Message[],
  threads: Map<string, Actor>,
  receipts: Receipt[],
  selected: string,
  organization: boolean,
) {
  const parsed = messages.map((m) => ({
    m,
    actor: threads.get(m.threadId),
    blocks: storedMessageBlocks(m),
  }));
  return parsed
    .flatMap(({ m, actor, blocks }) => {
      if (!actor || m.role !== "bot" || m.botId !== actor.id) return [];
      const sent = blocks.find((b) => b.kind === "bot_message_sent");
      if (!sent || sent.intent === "result" || sent.intent === "status") return [];
      const peer = [...threads.values()].find((t) => t.id === sent.toBotId);
      if (!peer || (!organization && actor.id !== selected && peer.id !== selected)) return [];
      const receipt = receipts.find(
        (d) => d.sent_message === m.id && d.initiator === actor.id && d.executor === peer.id,
      );
      const answer = parsed
        .filter(
          (x) =>
            x.m.threadId === m.threadId &&
            x.m.role === "user" &&
            x.m.replyToMessageId === m.id &&
            (!receipt?.result_message || receipt.result_message === x.m.id) &&
            x.blocks.some(
              (b) =>
                b.kind === "bot_message_received" &&
                b.fromBotId === peer.id &&
                (b.intent === "result" || b.intent === "status"),
            ),
        )
        .sort(
          (a, b) =>
            Number(
              b.blocks.some((t) => t.kind === "bot_message_received" && t.intent === "result"),
            ) -
            Number(
              a.blocks.some((t) => t.kind === "bot_message_received" && t.intent === "result"),
            ),
        )[0];
      const reply = answer?.blocks.find(
        (b) =>
          b.kind === "bot_message_received" &&
          b.fromBotId === peer.id &&
          (b.intent === "result" || b.intent === "status"),
      );
      return [
        {
          id: m.id,
          from: actor,
          to: { ...peer, label: receipt?.role_name || peer.label },
          prompt: sent.text,
          reply: reply?.kind === "bot_message_received" ? reply.text : null,
          receiptId: answer?.m.id ?? null,
          returnedAt: answer?.m.createdAt ?? null,
          at: m.createdAt,
          elapsed: answer
            ? Math.max(0, answer.m.createdAt.getTime() - m.createdAt.getTime())
            : null,
          state: answer
            ? reply?.kind === "bot_message_received" && reply.intent === "status"
              ? "进度更新"
              : "已回传"
            : receipt?.status === "failed"
              ? "执行失败"
              : receipt?.status === "cancelled"
                ? "已取消"
                : "等待回传",
          kind: receipt ? "任务委派" : sent.intent === "question" ? "跨岗请示" : "协同沟通",
        },
      ];
    })
    .slice(0, 24);
}

export async function exchanges(
  db: PrismaClient,
  scope: Subject,
  peers: Target[],
  selected: Target,
) {
  const { org, userId, spaceId, botId } = scope;
  const ids = peers.map((p) => p.bot).filter((b): b is string => !!b);
  const threads = await db.thread.findMany({
    where: {
      userId,
      spaceId,
      botId: { in: ids },
      archivedAt: null,
      bot: { userId, spaceId, archivedAt: null },
      groupId: null,
      helperBotId: null,
      externalConversationId: null,
    },
    select: { id: true, botId: true },
  });
  const actors = new Map<string, Actor>();
  for (const t of threads) {
    const p = peers.find((x) => x.bot === t.botId);
    if (p?.bot)
      actors.set(t.id, {
        id: p.bot,
        name: p.name,
        label: p.label,
        color: p.color,
        avatarSet: p.avatar_set,
      });
  }
  if (!threads.some((t) => t.botId === botId)) return [];
  const receipts = await db.$queryRaw<
    Receipt[]
  >`SELECT d.sent_message,d.result_message,d.role_name,d.initiator,d.executor,r.status
 FROM torchling_governance.task_delegations d LEFT JOIN public.runs r ON r.id=d.child_run AND r."botId"=d.executor AND r."userId"=d.uid AND r."spaceId"=d.space
 WHERE d.org=${org} AND d.uid=${userId} AND d.space=${spaceId} AND d.kind='bot' AND d.sent_message IS NOT NULL
 AND coalesce(d.executor_space,d.space)=d.space AND (d.initiator=${botId} OR d.executor=${botId} OR ${selected.mode === "organization"})
 ORDER BY d.created_at DESC LIMIT 48`;
  // Cover direct questions as well as governed delegations. Both echoes live
  // in the same sender thread. Never follow a raw link to a service conversation.
  const keys = receipts.flatMap((d) => [
    d.sent_message,
    ...(d.result_message ? [d.result_message] : []),
  ]);
  const where = { threadId: { in: [...actors.keys()] }, role: { in: ["user", "bot"] } };
  const select = {
    id: true,
    runId: true,
    botId: true,
    role: true,
    threadId: true,
    replyToMessageId: true,
    createdAt: true,
    blocks: true,
  };
  const messages = await db.message.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: 180,
    select,
  });
  const seen = new Set(messages.map((m) => m.id));
  const missing = keys.filter((key) => !seen.has(key));
  if (missing.length)
    messages.push(
      ...(await db.message.findMany({ where: { ...where, id: { in: missing } }, select })),
    );
  const links = await workLinks(db, scope, true);
  return pairMessages(
    messages.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    actors,
    receipts,
    botId,
    selected.mode === "organization",
  ).map((item) => {
    const run = messages.find((m) => m.id === item.id)?.runId;
    const link = links.find((l) =>
      l.sent
        ? l.sent === item.id && l.sender === item.from.id && l.executor === item.to.id
        : l.run === run && l.executor === item.from.id,
    );
    return { ...item, link };
  });
}
