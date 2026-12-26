import { MessageBlock } from "@rakazo/contracts";
import {
  BOT_MESSAGE_MAX_LENGTH,
  BOT_MESSAGE_TOO_LONG,
  botMessageContext,
  botMessageHopExhausted,
  nextBotMessageHop,
  renderBotGroupDirectory,
  renderGroupMembersContext,
  resolveBotAddress,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  IsolationError,
  lockSpaceGroup,
  openGroupBatch,
  recordGroupChild,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  touchGroupUpdatedAt,
} from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { escalateBotChain } from "../messaging/bot-messages.js";
import { runLeaseFor } from "../runs/assembly/run-messages.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";

/** Shared entry for the single-recipient tool and explicit parallel batches. */
export async function delegateGroupTasks(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "jobs" | "runLease" | "notifications">,
  run: {
    id: string;
    spaceId: string;
    threadId: string;
    botId: string;
    userId: string;
  },
  groupId: string,
  input: {
    bot_ids?: string[];
    bot_id?: string;
    confirm_name?: string;
    message: string;
    deliveryKey?: string;
    /** Saved attachments, shown on the handoff and copied to the next bot's computer. */
    files?: Array<Extract<MessageBlock, { kind: "image" | "file" }>>;
  },
) {
  const targets = input.bot_ids;
  if (
    targets !== undefined &&
    (!Array.isArray(targets) ||
      targets.length < 1 ||
      targets.length > 9 ||
      targets.some((id) => typeof id !== "string" || !id.trim()) ||
      new Set(targets).size !== targets.length ||
      input.bot_id !== undefined ||
      input.confirm_name !== undefined ||
      input.files?.length)
  ) {
    return { error: "pass distinct group bot_ids without a single target or files" } as const;
  }
  const text = input.message.trim();
  if (!text) {
    return { error: `message must contain 1 to ${BOT_MESSAGE_MAX_LENGTH} characters` } as const;
  }
  if (text.length > BOT_MESSAGE_MAX_LENGTH) return { error: BOT_MESSAGE_TOO_LONG } as const;
  const committed = await deps.prisma.$transaction(async (tx) => {
    try {
      await lockSpaceGroup(tx, run, groupId);
    } catch (error) {
      if (error instanceof IsolationError)
        return { error: "group is no longer available" } as const;
      throw error;
    }
    const group = await tx.chatGroup.findFirst({
      where: { id: groupId, spaceId: run.spaceId, archivedAt: null },
      include: {
        thread: { select: { id: true } },
        members: {
          where: { bot: { archivedAt: null } },
          include: { bot: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!group?.thread) return { error: "group is no longer available" } as const;
    const targetThreadId = group.thread.id;
    // Match message_bot's lock order and serialize source cancellation/clearing with delivery.
    for (const threadId of [...new Set([run.threadId, targetThreadId])].sort()) {
      await tx.$queryRaw`SELECT id FROM threads WHERE id = ${threadId} FOR UPDATE`;
    }
    const activeSource = await tx.run.findFirst({
      where: {
        id: run.id,
        spaceId: run.spaceId,
        threadId: run.threadId,
        botId: run.botId,
        userId: run.userId,
        status: "running",
      },
      select: {
        id: true,
        thread: { select: { groupId: true } },
        sourceMessage: { select: { blocks: true } },
      },
    });
    if (!activeSource) return { error: "source run is no longer active" } as const;
    const inGroup = targetThreadId === run.threadId;
    if (!inGroup && activeSource.thread.groupId) {
      return { error: "group handoffs must stay in the current group" } as const;
    }
    if (!group.members.some((member) => member.bot.id === run.botId)) {
      return { error: "source bot is no longer a group member" } as const;
    }

    // One durable batch per group turn, or per tool effect for an outside sender.
    const deliveryKey = `group-handoff:${inGroup ? run.id : (input.deliveryKey ?? run.id)}`;
    const existing = await tx.message.findUnique({
      where: { threadId_clientNonce: { threadId: targetThreadId, clientNonce: deliveryKey } },
      select: {
        id: true,
        sourceRuns: {
          orderBy: { createdAt: "asc" },
          take: 9,
          select: { id: true, botId: true },
        },
      },
    });
    if (existing) {
      const nextRun = existing.sourceRuns[0];
      const event = await tx.event.findFirst({
        where: {
          threadId: targetThreadId,
          type: "group.handoff",
          payload: { path: ["messageId"], equals: existing.id },
        },
        orderBy: { seq: "desc" },
        select: { seq: true },
      });
      if (!nextRun || !event) return { error: "recorded handoff is incomplete" } as const;
      return {
        ok: true,
        botId: nextRun.botId,
        runId: nextRun.id,
        runIds: existing.sourceRuns.map((child) => child.id),
        eventSeq: event.seq,
        threadId: targetThreadId,
        inGroup,
        groupName: group.name,
      } as const;
    }

    const members = group.members.map((member) => member.bot);
    const target = resolveBotAddress(members, { botId: input.bot_id, name: input.confirm_name });
    const targetIds: string[] = Array.isArray(targets) ? targets : target ? [target.id] : [];
    if (!targetIds.length || targetIds.some((id) => !members.some((m) => m.id === id)))
      return { error: "handoff target is not a group member" } as const;
    if (targetIds.includes(run.botId)) return { error: "cannot hand off to yourself" } as const;
    const targetId = targetIds[0]!;

    let sourceBlocks: MessageBlock[] = [];
    if (activeSource.sourceMessage) {
      const parsedSource = MessageBlock.array().safeParse(activeSource.sourceMessage.blocks);
      if (!parsedSource.success) {
        return { error: "cannot verify the group handoff chain" } as const;
      }
      sourceBlocks = parsedSource.data;
    }
    const sourceHandoff = sourceBlocks.find(
      (block): block is Extract<MessageBlock, { kind: "handoff" }> => block.kind === "handoff",
    );
    const hop = nextBotMessageHop(sourceHandoff?.hop ?? botMessageContext(sourceBlocks)?.hop);
    if (botMessageHopExhausted(hop)) {
      return {
        exhausted: true,
        error:
          "group handoff limit reached for this chain; finish the current stage in the shared thread instead",
      } as const;
    }

    const batch = await openGroupBatch(tx, { ...run, groupId }, targetIds, hop);
    if (batch.error) return { error: batch.error } as const;
    const routeKind = inGroup ? "call" : "invite";
    // The legacy outside single handoff keeps its block shape. Its event carries the invite route.
    const handoffs: MessageBlock[] = targetIds.map((toBotId) => ({
      kind: "handoff",
      fromBotId: run.botId,
      toBotId,
      text,
      hop,
      ...(routeKind === "call" || targetIds.length > 1 ? { routeKind } : {}),
    }));
    const message = await createThreadMessageInTransaction(tx, {
      threadId: targetThreadId,
      role: "bot",
      blocks: [...handoffs, ...(input.files ?? [])],
      botId: run.botId,
      runId: inGroup ? run.id : undefined,
      clientNonce: deliveryKey,
      lease: inGroup ? runLeaseFor(deps, run.id) : undefined,
    });
    const runIds: string[] = [];
    for (const callee of targetIds) {
      const task = await tx.task.create({
        data: {
          spaceId: run.spaceId,
          botId: callee,
          threadId: targetThreadId,
          userId: run.userId,
          prompt: text,
          status: "queued",
        },
      });
      const nextRun = await tx.run.create({
        data: {
          spaceId: run.spaceId,
          botId: callee,
          threadId: targetThreadId,
          taskId: task.id,
          userId: run.userId,
          status: "queued",
          trigger: "follow_up",
          sourceMessageId: message.id,
        },
      });
      await recordGroupChild(tx, batch, callee, nextRun.id);
      runIds.push(nextRun.id);
    }
    const event = await appendEventInTransaction(tx, {
      spaceId: run.spaceId,
      threadId: targetThreadId,
      botId: run.botId,
      type: "group.handoff",
      runId: inGroup ? run.id : undefined,
      lease: inGroup ? runLeaseFor(deps, run.id) : undefined,
      payload: {
        messageId: message.id,
        routeKind,
        batchId: batch.batchId,
        toBotIds: targetIds,
        fromBotId: run.botId,
        toBotId: targetId,
        text,
      },
    });
    await touchGroupUpdatedAt(tx, groupId);
    return {
      ok: true,
      botId: targetId,
      runId: runIds[0]!,
      runIds,
      eventSeq: event.seq,
      threadId: targetThreadId,
      inGroup,
      groupName: group.name,
    } as const;
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  if ("error" in committed) {
    // Release group/thread locks before taking the owner's advisory lock.
    if ("exhausted" in committed)
      await bestEffort("group hop escalation", escalateBotChain(deps, run));
    return { error: committed.error } as const;
  }
  await Promise.all(committed.runIds.map((id) => wakeRun(deps.jobs, id)));
  await deps.events.notify(committed.threadId, committed.eventSeq);
  return {
    ok: true,
    botId: committed.botId,
    runId: committed.runId,
    runIds: committed.runIds,
    groupId,
    groupName: committed.groupName,
    note: committed.inGroup
      ? "Handoff recorded. End this turn. You will receive one follow-up after all members finish."
      : "Handoff recorded in the selected group. The next bot will reply there. Continue any independent work.",
  };
}

export const handoffToGroupBot = delegateGroupTasks;

export async function loadGroupContext(
  prisma: PrismaClient,
  groupId: string,
  self: { id: string; name: string },
  sharedSpace = false,
): Promise<string | undefined> {
  const group = await prisma.chatGroup.findUnique({
    where: { id: groupId },
    include: {
      members: {
        where: { bot: { archivedAt: null } },
        include: {
          bot: { select: { id: true, name: true, description: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!group) return undefined;
  return renderGroupMembersContext(
    group.name,
    group.members.map((member) => member.bot),
    self,
    sharedSpace,
  );
}

/** Only the current bot's active groups in its space are discoverable. */
export async function loadBotGroupDirectory(
  prisma: PrismaClient,
  actor: { botId: string; spaceId: string },
): Promise<string | undefined> {
  const groups = await prisma.chatGroup.findMany({
    where: {
      spaceId: actor.spaceId,
      archivedAt: null,
      members: { some: { botId: actor.botId, bot: { archivedAt: null } } },
      thread: { isNot: null },
    },
    select: {
      id: true,
      name: true,
      members: {
        where: { bot: { archivedAt: null } },
        select: { bot: { select: { id: true, name: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 40,
  });
  return renderBotGroupDirectory(
    groups.map((group) => ({
      id: group.id,
      name: group.name,
      members: group.members.map((member) => member.bot),
    })),
  );
}
