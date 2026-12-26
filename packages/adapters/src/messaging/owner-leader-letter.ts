import type { MessageBlock } from "@rakazo/contracts";
import { BOT_MESSAGE_MAX_LENGTH } from "@rakazo/core";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  readMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  withTransactionRetry,
} from "@rakazo/db";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";

export function leaderLetter(text: string) {
  const cmd =
    /^(?:请(?:帮我)?|帮我)?(?:把(?:以下|这条)消息)?(?:转发|转告|转交)(?:给)?\s*(?:[「“]([^」”\n]+)[」”]\s*(?:的)?(?:AI\s*组织)?负责人|([^：:\n]+?)(?:的)?(?:组织)?负责人|(私人主\s*Bot|主\s*Bot))\s*[：:]\s*([\s\S]+)$/iu.exec(
      text.trim(),
    );
  if (!cmd) return null;
  return { home: !!cmd[3], organization: (cmd[1] ?? cmd[2] ?? "").trim(), body: cmd[4]!.trim() };
}

type Source = {
  id: string;
  botId: string;
  spaceId: string;
  userId: string;
  threadId: string;
  sourceMessageId?: string | null;
};
type Destination = { id: string; name: string; space: string; thread: string };

// An authenticated owner's explicit text transfer. Received mail is informational;
// it cannot start a target run, invoke a tool, or act as a management command.
export async function forwardOwnerLetter(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "runLease">,
  org: string,
  run: Source,
  requested: NonNullable<ReturnType<typeof leaderLetter>>,
) {
  if (!requested.body || requested.body.length > BOT_MESSAGE_MAX_LENGTH)
    return "请缩短要转发的正文。";
  const result = await withTransactionRetry(() =>
    deps.prisma.$transaction(async (tx) => {
      const origin = await tx.run.findFirst({
        where: {
          id: run.id,
          trigger: "user",
          status: "running",
          userId: run.userId,
          spaceId: run.spaceId,
          botId: run.botId,
          threadId: run.threadId,
          thread: { groupId: null, externalConversationId: null },
        },
        select: {
          sourceMessage: {
            select: { id: true, threadId: true, authorUserId: true, role: true, blocks: true },
          },
          bot: { select: { name: true, disabledBuiltinTools: true } },
        },
      });
      const src = origin?.sourceMessage;
      if (
        !src ||
        src.threadId !== run.threadId ||
        src.role !== "user" ||
        src.authorUserId !== run.userId ||
        origin.bot.disabledBuiltinTools.includes("message_bot")
      )
        return { error: "请从自己的主 Bot 或组织负责人私聊发起，并确认已启用 Bot 消息。" };
      const { intact, blocks } = readMessageBlocks(src);
      const literal =
        intact && blocks.length === 1 && blocks[0]?.kind === "text"
          ? leaderLetter(blocks[0].text)
          : null;
      if (
        !literal ||
        literal.home !== requested.home ||
        literal.organization !== requested.organization ||
        literal.body !== requested.body
      )
        return { error: "请在一条纯文字消息中写明收件人和转发正文。" };
      const choices = await tx.$queryRaw<Destination[]>`
      WITH home_endpoint AS (
        SELECT h.main_bot AS bot,h.space,true AS personal,''::text AS name
        FROM torchling_governance.personal_workspaces h
        WHERE h.org=${org} AND h.uid=${run.userId} AND h.main_bot IS NOT NULL
        FOR SHARE OF h
      ), team_endpoints AS (
        SELECT a.leader AS bot,a.space_id AS space,false AS personal,a.name
        FROM torchling_governance.ai_organizations a
        JOIN torchling_governance.locked_team_leaders am ON am.ai_org=a.id AND am.bot=a.leader
        JOIN torchling_governance.current_private_coordinators w ON w.org=a.org AND w.owner_id=a.owner_id
          AND w.space_id=a.space_id AND w.bot=a.leader
        WHERE a.org=${org} AND a.owner_id=${run.userId}
          AND (a.space_id=${run.spaceId} OR a.name=${literal.organization})
        ORDER BY a.id FOR SHARE OF a,w
      ), addresses AS (
        SELECT * FROM home_endpoint UNION ALL SELECT * FROM team_endpoints
      ), eligible AS (
        SELECT b.id,b.name,s.id AS space,e.personal,e.name AS address
        FROM addresses e
        JOIN public.bots b ON b.id=e.bot AND b."spaceId"=e.space AND b."userId"=${run.userId} AND b."archivedAt" IS NULL
        JOIN public.spaces s ON s.id=e.space AND s."organizationId"=${org} AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
        JOIN public.space_members sm ON sm."spaceId"=s.id AND sm."userId"=b."userId" AND sm."organizationId"=s."organizationId" AND sm.role='owner'
        JOIN public.member m ON m."organizationId"=s."organizationId" AND m."userId"=b."userId" AND m.role IN ('member','admin','owner')
        JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
        WHERE torchling_governance.bot_access_workspace(s."organizationId",b."userId",b.id,s.id) IS NOT NULL
          AND NOT EXISTS(SELECT FROM public.space_members extra WHERE extra."spaceId"=s.id AND extra."userId"<>b."userId")
        ORDER BY b.id FOR SHARE OF b,s,sm,m,u
      )
      SELECT dst.id,dst.name,dst.space,t.id AS thread
      FROM eligible sender JOIN eligible dst ON dst.space<>sender.space AND dst.id<>sender.id
      JOIN public.threads t ON t."isHome" AND t."botId"=dst.id AND t."userId"=${run.userId} AND t."spaceId"=dst.space
        AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
      WHERE sender.id=${run.botId} AND sender.space=${run.spaceId}
        AND dst.personal=${literal.home} AND dst.address=${literal.organization}`;
      if (choices.length !== 1)
        return {
          error: choices.length
            ? "有多个同名组织，请先在能力中心区分组织名称。"
            : "未转发。仅私人主 Bot 和本人各 AI 组织的现任负责人可跨空间互发消息。请在相应会话中指定另一个空间的负责人或私人主 Bot，并核对组织全名。",
        };
      const target = choices[0]!;
      for (const thread of [run.threadId, target.thread].sort())
        await tx.$queryRaw`SELECT id FROM public.threads WHERE id=${thread} FOR UPDATE`;
      const nonce = "owner-letter/" + src.id;
      const exists = await tx.message.findUnique({
        where: { threadId_clientNonce: { threadId: run.threadId, clientNonce: nonce } },
      });
      if (exists) return { name: target.name, events: [] };
      const sent: MessageBlock = {
        kind: "bot_message_sent",
        toBotId: target.id,
        toBotName: target.name,
        text: literal.body,
        intent: "fyi",
      };
      const out = await createThreadMessageInTransaction(tx, {
        threadId: run.threadId,
        role: "bot",
        botId: run.botId,
        runId: run.id,
        lease: runLeaseFor(deps, run.id),
        blocks: [sent],
        clientNonce: nonce,
        replyToMessageId: src.id,
      });
      const received: MessageBlock = {
        kind: "bot_message_received",
        fromBotId: run.botId,
        fromBotName: origin.bot.name,
        text: literal.body,
        hop: 1,
        intent: "fyi",
        returnToMessageId: out.id,
      };
      const incoming = await createThreadMessageInTransaction(tx, {
        threadId: target.thread,
        role: "user",
        blocks: [received],
        clientNonce: nonce,
        markUnread: true,
      });
      const events = [];
      for (const [spaceId, threadId, botId, message, block] of [
        [run.spaceId, run.threadId, run.botId, out, sent],
        [target.space, target.thread, target.id, incoming, received],
      ] as const) {
        const event = await appendEventInTransaction(tx, {
          spaceId,
          threadId,
          botId,
          type: "thread.message.created",
          payload: {
            messageId: message.id,
            role: block.kind === "bot_message_sent" ? "bot" : "user",
            blocks: [block],
          },
        });
        events.push({ threadId, seq: event.seq });
      }
      return { name: target.name, events };
    }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );
  if ("error" in result) return result.error!;
  for (const event of result.events) await deps.events.notify(event.threadId, event.seq);
  return "已送达「" + result.name + "」的会话。";
}
