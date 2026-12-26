import { createHash } from "node:crypto";
import type { BotMessageIntent, MessageBlock } from "@rakazo/contracts";
import {
  BOT_MESSAGE_MAX_HOPS,
  BOT_MESSAGE_MAX_LENGTH,
  BOT_MESSAGE_TOO_LONG,
  botMessageContext,
  botMessageHopExhausted,
  botMessageWaitingText,
  buildBotMessageWakePrompt,
  clampBotMessage,
  nextBotMessageHop,
  resolveBotAddress,
  retry,
  sanitizeMessagingLabel,
} from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  companyWorkspaceOrg,
  createThreadMessageInTransaction,
  homeThreadOf,
  homeThreadSelect,
  isUniqueViolation,
  runAsSystem,
  spaceTakesWork,
  storedMessageBlocks,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  withTransactionRetry,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { bindDelegatedTask, planDelegation } from "../models/torchling-router/delegation-plan.js";
import {
  aiOrgRoutingPeers,
  privateRoutingPeers,
} from "../models/torchling-router/routing-peers.js";
import { proactiveClient } from "../proactive/briefing-digest.js";
import { escalateHopExhausted } from "../proactive/proactive-gate.js";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { persistHomeCard } from "../runs/lifecycle/run-notifications.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";

/**
 * The hop the current run sits at, read back from the message that woke this
 * bot. A run a person started carries no bot message, so it starts at 0.
 */
export async function currentBotMessageHop(
  prisma: PrismaClient,
  sourceMessageId: string | null | undefined,
): Promise<number> {
  if (!sourceMessageId) return 0;
  const source = await prisma.message.findUnique({
    where: { id: sourceMessageId },
    select: { blocks: true },
  });
  const blocks = source ? storedMessageBlocks({ id: sourceMessageId, blocks: source.blocks }) : [];
  return (
    botMessageContext(blocks)?.hop ?? blocks.find((block) => block.kind === "handoff")?.hop ?? 0
  );
}

export async function loadBotMessageContext(
  prisma: PrismaClient,
  sourceMessageId: string | null | undefined,
) {
  return (await deliverySource(prisma, sourceMessageId)).context;
}

async function deliverySource(prisma: PrismaClient, sourceMessageId: string | null | undefined) {
  if (!sourceMessageId) return { context: undefined, hop: undefined };
  const source = await prisma.message.findUnique({
    where: { id: sourceMessageId },
    select: { blocks: true, replyTo: { select: { id: true, blocks: true } } },
  });
  const blocks = source ? storedMessageBlocks({ id: sourceMessageId, blocks: source.blocks }) : [];
  const context = botMessageContext(blocks);
  if (!context)
    return { context: undefined, hop: blocks.find((block) => block.kind === "handoff")?.hop };
  const replyBlocks = source?.replyTo ? storedMessageBlocks(source.replyTo) : [];
  const repliesToRequest =
    (context.intent === "result" || context.intent === "status" || context.intent === "fyi") &&
    replyBlocks.some(
      (block) =>
        block.kind === "bot_message_sent" &&
        block.toBotId === context.fromBotId &&
        (block.intent === undefined || block.intent === "request" || block.intent === "question"),
    );
  const repliesToQuestion =
    (context.intent === "result" || context.intent === "status") &&
    replyBlocks.some(
      (block) =>
        block.kind === "bot_message_sent" &&
        block.intent === "question" &&
        block.toBotId === context.fromBotId,
    );
  return {
    hop: context.hop,
    context: {
      ...context,
      repliesToRequest,
      ...(repliesToQuestion ? { repliesToQuestion: true } : {}),
    },
  };
}

/** Bots named in a resolution error; a large Space must not turn one tool result into a wall. */
const REACHABLE_BOTS_MAX = 12;

/**
 * What a failed lookup could have used instead. The candidates are already loaded for the
 * lookup, and a bare "no bot found" leaves a weaker model retrying the same name or reporting
 * the tool broken. Bots without a chat cannot be delivered to, and a bot cannot message
 * itself, so neither is offered.
 */
export function unresolvedBotError(
  candidates: readonly { id: string; name: string; threads: readonly { id: string }[] }[],
  senderId: string,
): string {
  const reachable = candidates.filter((bot) => bot.id !== senderId && homeThreadOf(bot));
  if (reachable.length === 0) {
    return "no bot found with that id or name. No other bot in this space has a chat to message";
  }
  const listed = reachable
    .slice(0, REACHABLE_BOTS_MAX)
    .map((bot) => `${sanitizeMessagingLabel(bot.name)} (${bot.id})`);
  const hidden = reachable.length - listed.length;
  return `no bot found with that id or name. Bots reachable from this space (use bot_id): ${listed.join("; ")}${
    hidden > 0 ? `; and ${hidden} more` : ""
  }`;
}

type HopRun = { id: string; spaceId: string; botId: string; userId: string; threadId: string };

function sourceStatus(returnFrom?: "ended" | "waiting") {
  if (returnFrom === "ended") return { in: ["completed", "failed", "cancelled"] };
  return returnFrom === "waiting" ? "waiting_input" : "running";
}

// Group children share a source message. Peer messages point back to the
// sender's outbound message. Follow those durable edges only on exhaustion.
async function chainRoot(
  tx: Prisma.TransactionClient,
  run: HopRun,
  returnFrom?: "ended" | "waiting",
) {
  const { spaceId, userId } = run;
  let id = run.id;
  const seen = new Set<string>();
  for (let depth = 0; depth <= BOT_MESSAGE_MAX_HOPS; depth++) {
    if (seen.has(id)) break;
    seen.add(id);
    const current = await tx.run.findFirst({
      where: {
        id,
        spaceId,
        userId,
        ...(depth === 0
          ? { threadId: run.threadId, botId: run.botId, status: sourceStatus(returnFrom) }
          : {}),
      },
      select: { sourceMessage: { select: { id: true, runId: true, blocks: true } } },
    });
    if (!current) return depth === 0 ? null : id;
    const source = current.sourceMessage;
    if (!source) break;
    const blocks = storedMessageBlocks(source);
    if (blocks.some((block) => block.kind === "handoff")) {
      if (!source.runId) return source.id;
      id = source.runId;
      continue;
    }
    const peer = botMessageContext(blocks);
    if (!peer) break;
    if (!peer.returnToMessageId) return source.id;
    const sent = await tx.message.findFirst({
      where: { id: peer.returnToMessageId, botId: peer.fromBotId, thread: { spaceId } },
      select: { runId: true },
    });
    if (!sent?.runId) return source.id;
    id = sent.runId;
  }
  return id;
}

export async function escalateBotChain(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "notifications">,
  run: HopRun,
  returnFrom?: "ended" | "waiting",
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const publish = await runAsSystem(
    "escalate a verified hop limit to the chain owner's single exit",
    () =>
      deps.prisma.$transaction(async (tx) => {
        const chainId = await chainRoot(tx, run, returnFrom);
        if (!chainId) return;
        const { spaceId, userId, botId } = run;
        let committed: (() => Promise<void>) | undefined;
        await escalateHopExhausted(
          proactiveClient(tx),
          { org, userId, spaceId, sourceBotId: botId, chainId },
          async (_, alert) => {
            committed = await persistHomeCard(
              deps,
              tx,
              {
                org,
                userId,
                spaceId: alert.exitSpaceId,
                botId: alert.exitBotId,
                key: alert.dedupeKey,
                text: alert.title,
              },
              "help",
            );
          },
        );
        return committed;
      }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );
  if (publish) await publish();
}

export async function messageBot(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs" | "runLease" | "notifications">,
  run: {
    id: string;
    spaceId: string;
    threadId: string;
    botId: string;
    userId: string;
    sourceMessageId?: string | null;
  },
  sender: { id: string; name: string },
  input: {
    bot_id?: string;
    confirm_name?: string;
    message: string;
    intent?: BotMessageIntent;
    deliveryKey?: string;
    plannedTask?: string;
    /** Attachments filed under the recipient's chat, shown there and copied to its computer. */
    files?: Array<Extract<MessageBlock, { kind: "image" | "file" }>>;
  },
  /** `ended` or `waiting` sends a return to the requester from a run that is no longer running. */
  options?: { returnFrom?: "ended" | "waiting"; forceUnread?: boolean },
) {
  const message = String(input.message ?? "").trim();
  if (!message) return { ok: false as const, error: "message is required" };
  if (message.length > BOT_MESSAGE_MAX_LENGTH) {
    return { ok: false as const, error: BOT_MESSAGE_TOO_LONG };
  }

  const { context: sourceContext, hop: previous } = await deliverySource(
    deps.prisma,
    run.sourceMessageId,
  );
  const intent = input.intent ?? "request";
  // A peer call from a group handoff continues the same chain.
  const hop = nextBotMessageHop(previous);

  const candidates = await deps.prisma.bot.findMany({
    where: { spaceId: run.spaceId, archivedAt: null },
    select: { id: true, name: true, ...homeThreadSelect({ id: true }) },
  });
  const target = resolveBotAddress(candidates, {
    botId: input.bot_id,
    name: input.confirm_name,
  });
  if (!target) {
    return { ok: false as const, error: unresolvedBotError(candidates, sender.id) };
  }
  if (target.id === sender.id) return { ok: false as const, error: "a bot cannot message itself" };
  const returnFrom = options?.returnFrom;
  const returnsToSender =
    returnFrom !== undefined &&
    (intent === "result" || intent === "status") &&
    (sourceContext?.intent === undefined ||
      sourceContext.intent === "request" ||
      sourceContext.intent === "question") &&
    sourceContext?.fromBotId === target.id;
  if (botMessageHopExhausted(hop) && (!returnsToSender || companyWorkspaceOrg())) {
    await bestEffort("peer hop escalation", escalateBotChain(deps, run, returnFrom));
    return {
      exhausted: true as const,
      ok: false as const,
      error:
        "bot-to-bot message limit reached for this chain; report back to the user instead of messaging another bot",
    };
  }

  // Only a reply follows the request's outbound message. New requests always start at Home.
  const isReply =
    (intent === "result" || intent === "status") && sourceContext?.fromBotId === target.id;
  const replyToMessageId = isReply ? sourceContext.returnToMessageId : undefined;
  if ((isReply || returnFrom) && !replyToMessageId) {
    return { ok: false as const, error: "The original request is no longer available" };
  }
  const targetThreadId = replyToMessageId
    ? (
        await deps.prisma.message.findFirst({
          where: {
            id: replyToMessageId,
            botId: target.id,
            role: "bot",
            thread: {
              botId: target.id,
              spaceId: run.spaceId,
              OR: [{ isHome: true }, { userId: run.userId }],
            },
          },
          select: { threadId: true },
        })
      )?.threadId
    : homeThreadOf(target)?.id;
  if (!targetThreadId)
    return { ok: false as const, error: `${target.name} has no chat to deliver to` };

  // A tool call can be re-executed after a lease expiry, so a delivery has to be
  // replayable: without this the recipient is messaged twice and woken twice.
  const deliveryKey = input.deliveryKey ? `bot-message:${input.deliveryKey}` : undefined;
  const replayed = () =>
    ({
      ok: true as const,
      botId: target.id,
      name: target.name,
      delivered: message,
      replayed: true as const,
      note: `Already sent to ${target.name} in this turn; it was not sent again.`,
    }) as const;

  const wakePrompt = buildBotMessageWakePrompt({ from: sender, text: message, intent });
  const outboundBlock: MessageBlock = {
    kind: "bot_message_sent",
    toBotId: target.id,
    toBotName: target.name,
    text: message,
    intent,
  };
  const files = input.files ?? [];

  let committed:
    | {
        ok: true;
        runId: string;
        targetEventSeq: number;
        senderEventSeq: number;
      }
    | {
        ok: false;
        error: string;
      }
    | {
        ok: true;
        replayed: true;
      };
  try {
    committed = await withTransactionRetry(() =>
      deps.prisma.$transaction(async (tx) => {
        if (!(await spaceTakesWork(tx, run.spaceId)))
          return { ok: false as const, error: "this Space is being deleted" };
        for (const threadId of [run.threadId, targetThreadId].sort()) {
          await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
        }
        // Claim the delivery key inside the transaction so a concurrent retry
        // either sees the winner or loses on the unique (threadId, clientNonce).
        if (deliveryKey) {
          const already = await tx.message.findUnique({
            where: { threadId_clientNonce: { threadId: targetThreadId, clientNonce: deliveryKey } },
            select: { id: true },
          });
          if (already) return { ok: true as const, replayed: true as const };
        }

        const senderStillRunning = await tx.run.findFirst({
          where: {
            id: run.id,
            spaceId: run.spaceId,
            threadId: run.threadId,
            botId: run.botId,
            userId: run.userId,
            status: sourceStatus(returnFrom),
          },
          select: { id: true },
        });
        if (!senderStillRunning)
          return { ok: false as const, error: "source run is no longer active" };

        // Re-read the target inside the transaction: it can be archived between
        // resolving it above and committing here.
        const stillAddressable = await tx.bot.findFirst({
          where: {
            id: target.id,
            spaceId: run.spaceId,
            archivedAt: null,
            threads: { some: { id: targetThreadId, archivedAt: null } },
          },
          select: { id: true },
        });
        if (!stillAddressable)
          return { ok: false as const, error: `${target.name} is no longer available` };

        const org = companyWorkspaceOrg();
        if (org && intent === "question") {
          const privatePeers = await privateRoutingPeers(tx, org, run);
          const peers = privatePeers.some((peer) => peer.self)
            ? privatePeers
            : await aiOrgRoutingPeers(tx, org, run);
          const userRun = await tx.run.findFirst({
            where: {
              id: run.id,
              trigger: "user",
              thread: { groupId: null, externalConversationId: null },
            },
            select: { bot: { select: { disabledBuiltinTools: true } } },
          });
          if (
            !userRun ||
            userRun.bot.disabledBuiltinTools.includes("message_bot") ||
            files.length ||
            !peers.some((peer) => peer.self) ||
            !peers.some((peer) => peer.id === target.id)
          )
            return { ok: false as const, error: "当前会话无权向该 Bot 发起咨询。" };
        }
        const prepared =
          org && intent === "request"
            ? await planDelegation(tx, org, run, {
                kind: "bot",
                id: target.id,
                task: input.plannedTask ?? message,
                key:
                  input.deliveryKey ??
                  `bot/${target.id}/${createHash("sha256").update(message).digest("hex")}`,
              })
            : undefined;
        if (prepared && "error" in prepared) return { ok: false as const, error: prepared.error! };
        if (prepared?.plan?.decision === "denied")
          return { ok: false as const, error: prepared.plan.decision_reason };
        if (prepared?.replay) return { ok: true as const, replayed: true as const };

        // Echo into the sender's chat in the same transaction so a failed notify
        // cannot leave one side delivered and the other blank.
        const outbound = await createThreadMessageInTransaction(tx, {
          threadId: run.threadId,
          role: "bot",
          blocks: [outboundBlock],
          botId: run.botId,
          runId: run.id,
          markUnread: options?.forceUnread === true,
          allowCancelledRun: returnFrom === "ended",
          lease: runLeaseFor(deps, run.id),
        });
        const inboundBlock: MessageBlock = {
          kind: "bot_message_received",
          fromBotId: sender.id,
          fromBotName: sender.name,
          text: message,
          hop,
          intent,
          returnToMessageId: outbound.id,
        };
        const inbound = await createThreadMessageInTransaction(tx, {
          threadId: targetThreadId,
          role: "user",
          blocks: [inboundBlock, ...files],
          replyToMessageId,
          clientNonce: deliveryKey,
          markUnread: options?.forceUnread === true,
        });
        const task = await tx.task.create({
          data: {
            spaceId: run.spaceId,
            botId: target.id,
            threadId: targetThreadId,
            userId: run.userId,
            prompt: wakePrompt,
            status: "queued",
          },
        });
        const nextRun = await tx.run.create({
          data: {
            spaceId: run.spaceId,
            botId: target.id,
            threadId: targetThreadId,
            taskId: task.id,
            userId: run.userId,
            status: "queued",
            trigger: "bot_message",
            sourceMessageId: inbound.id,
          },
          select: { id: true },
        });
        await tx.message.update({ where: { id: inbound.id }, data: { runId: nextRun.id } });
        if (org && prepared?.plan) {
          await bindDelegatedTask(tx, prepared.plan, org, run.userId, task.id);
          await tx.$executeRaw`UPDATE torchling_governance.task_delegations SET sent_message=${outbound.id},child_run=${nextRun.id}
            WHERE id=${prepared.plan.id}::uuid`;
        } else if (
          org &&
          (intent === "result" || (intent === "status" && returnFrom === "ended")) &&
          sourceContext?.returnToMessageId
        ) {
          await tx.$executeRaw`UPDATE torchling_governance.task_delegations SET result_message=${inbound.id},return_run=${nextRun.id},returned_at=now()
            WHERE org=${org} AND uid=${run.userId} AND space=${run.spaceId} AND sent_message=${sourceContext.returnToMessageId}
            AND initiator=${target.id} AND executor=${run.botId} AND child_run=${run.id} AND result_message IS NULL`;
        }
        const inboundEvent = await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: targetThreadId,
          botId: target.id,
          type: "thread.message.created",
          runId: nextRun.id,
          payload: { messageId: inbound.id, role: "user", blocks: [inboundBlock, ...files] },
        });
        const outboundEvent = await appendEventInTransaction(tx, {
          spaceId: run.spaceId,
          threadId: run.threadId,
          botId: run.botId,
          type: "thread.message.created",
          runId: run.id,
          allowCancelledRun: returnFrom === "ended",
          lease: runLeaseFor(deps, run.id),
          payload: { messageId: outbound.id, role: "bot", blocks: [outboundBlock] },
        });
        return {
          ok: true as const,
          runId: nextRun.id,
          targetEventSeq: inboundEvent.seq,
          senderEventSeq: outboundEvent.seq,
        };
      }, THREAD_LOCK_TRANSACTION_OPTIONS),
    );
  } catch (error) {
    // Two concurrent retries can both miss the in-transaction lookup; the
    // loser hits the unique key. Treat that as a successful replay.
    if (deliveryKey && isUniqueViolation(error)) {
      const winner = await deps.prisma.message.findUnique({
        where: { threadId_clientNonce: { threadId: targetThreadId, clientNonce: deliveryKey } },
        select: { id: true },
      });
      if (winner) return replayed();
    }
    throw error;
  }
  if ("replayed" in committed) return replayed();
  if (!committed.ok) return committed;

  await deps.events.notify(targetThreadId, committed.targetEventSeq);
  await deps.events.notify(run.threadId, committed.senderEventSeq);
  await wakeRun(deps.jobs, committed.runId);
  return {
    ok: true as const,
    botId: target.id,
    name: target.name,
    delivered: message,
    note: `Sent to ${target.name}. Delivery is async; a reply wakes you later as a new message. Continue independent work; send another update later only if it adds something new.`,
  };
}

type DelegatedRun = {
  id: string;
  spaceId: string;
  threadId: string;
  botId: string;
  userId: string;
  sourceMessageId?: string | null;
};

/** The bot that handed this run its request or question, while it can still take a reply. */
async function requesterBot(prisma: PrismaClient, run: DelegatedRun) {
  const source = await loadBotMessageContext(prisma, run.sourceMessageId);
  if (!source) return undefined;
  const sourceIntent = source.intent ?? "request";
  if (sourceIntent !== "request" && sourceIntent !== "question") return undefined;
  // messageBot reaches only active bots of this space, so an archived or deleted
  // requester can never take the reply.
  const requester = await prisma.bot.findFirst({
    where: { id: source.fromBotId, spaceId: run.spaceId, archivedAt: null },
    select: { id: true },
  });
  return requester && { id: requester.id, intent: sourceIntent };
}

/** Return a delegated run's terminal outcome unless it already sent one explicitly. */
export async function returnBotMessageOutcome(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs">,
  run: DelegatedRun,
  sender: { id: string; name: string },
  text: string | { question: string; request: string },
  intent: "result" | "status" = "result",
  options?: { forceUnread?: boolean },
) {
  const requester = await requesterBot(deps.prisma, run);
  const requesterId = requester?.id;
  if (!requesterId) {
    await markBotOutcomeReturned(deps.prisma, run.id);
    // Handled: nothing to deliver. Return true so callers do not release a reservation.
    return true;
  }
  const sent = await deps.prisma.message.findMany({
    where: { threadId: run.threadId, runId: run.id },
    select: { id: true, blocks: true },
  });
  // Only an explicit result counts as a terminal outcome. Interim message_bot
  // status updates must not suppress the automatic final return.
  const alreadyReturned = sent.some((message) =>
    storedMessageBlocks(message).some(
      (block) =>
        block.kind === "bot_message_sent" &&
        block.toBotId === requesterId &&
        block.intent === "result",
    ),
  );
  if (alreadyReturned) {
    await markBotOutcomeReturned(deps.prisma, run.id);
    return true;
  }
  const outcome = await messageBot(
    deps,
    run,
    sender,
    {
      bot_id: requesterId,
      message: clampBotMessage(
        typeof text === "string"
          ? text
          : requester.intent === "question"
            ? text.question
            : text.request,
      ),
      intent,
      // One key per run so status vs result (executor vs reconciler) cannot double-deliver.
      deliveryKey: `auto-outcome:${run.id}`,
    },
    { returnFrom: "ended", forceUnread: options?.forceUnread },
  );
  // Exhaustion is terminal too. Recovery must not re-open the stopped chain.
  const handled = outcome.ok || "exhausted" in outcome;
  if (handled) await markBotOutcomeReturned(deps.prisma, run.id);
  return handled;
}

/**
 * Tell the requester a delegated run is waiting on the user, so it can say so instead of
 * hearing nothing until the user answers. `waitId` is the paused attempt: one notice per wait.
 */
export async function reportBotMessageWait(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs" | "runLease">,
  run: DelegatedRun & { trigger: string },
  sender: { id: string; name: string },
  ask: string,
  waitId: string,
) {
  if (run.trigger !== "bot_message") return;
  // The delivery key makes a repeat a replay, so any failure is worth another try.
  await bestEffort(
    "bot message wait notice",
    retry(() => sendWaitNotice(deps, run, sender, ask, waitId), {
      attempts: 3,
      retryable: () => true,
    }),
  );
}

async function sendWaitNotice(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs" | "runLease">,
  run: DelegatedRun,
  sender: { id: string; name: string },
  ask: string,
  waitId: string,
) {
  const requesterId = (await requesterBot(deps.prisma, run))?.id;
  if (!requesterId) return;
  const sent = await messageBot(
    deps,
    run,
    sender,
    {
      bot_id: requesterId,
      message: clampBotMessage(botMessageWaitingText(ask)),
      intent: "status",
      deliveryKey: `waiting:${waitId}`,
    },
    { returnFrom: "waiting", forceUnread: true },
  );
  if (!sent.ok) getLogger().warn("bot message wait notice not sent", { error: sent.error });
}

async function markBotOutcomeReturned(prisma: PrismaClient, runId: string) {
  await prisma.run.updateMany({
    where: {
      id: runId,
      status: { in: ["completed", "failed", "cancelled"] },
      botOutcomeReturnedAt: null,
    },
    data: { botOutcomeReturnedAt: new Date() },
  });
}
