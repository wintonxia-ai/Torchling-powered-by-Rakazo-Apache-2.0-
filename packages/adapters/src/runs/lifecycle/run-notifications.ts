import type { NotificationMessage } from "@rakazo/adapter-kit";
import type { MessageBlock } from "@rakazo/contracts";
import {
  BACKGROUND_HELPER_TRIGGER,
  displayName,
  isBackgroundRunTrigger,
  isOneShotRoutineCrons,
  isQuietHours,
  plainTextFromMarkdown,
  redactSecrets,
  truncatedPlainText,
  truncatePlainText,
} from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  appendEventInTransaction,
  companyWorkspaceOrg,
  countUnreadInboxChats,
  createThreadMessageInTransaction,
  membersSnoozing,
  runAsSystem,
  STRATEGIC_INITIATIVE_NONCE_PREFIX,
  storedMessageBlocks,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { notificationIdentity } from "../../notifications/notification-identity.js";
import type { Card } from "../../proactive/briefing-digest.js";
import { proactiveClient } from "../../proactive/briefing-digest.js";
import { gateProactiveDelivery } from "../../proactive/proactive-gate.js";
import { orgPolicy, proactiveReady, userSettings } from "../../proactive/proactive-store.js";
import { messageBlocksText } from "../assembly/run-replies.prompt.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";

const COMPLETION_NOTIFICATION_MAX_CHARS = 180;
const NOTIFY_RECIPIENTS_AT_ONCE = 5;

export async function runNotificationsEnabled(
  prisma: PrismaClient,
  run: { spaceId: string; userId: string; botId: string; threadId: string },
): Promise<boolean> {
  return (await runNotice(prisma, run)).enabled;
}

async function runNotice(
  prisma: PrismaClient,
  run: { spaceId: string; userId: string; botId: string; threadId: string },
  routineId?: string | null,
): Promise<{
  enabled: boolean;
  oneShot?: boolean;
  failurePaused?: boolean;
  topicOwner?: string;
  groupId: string | null;
  externalConversationId?: string | null;
  bot?: { id: string; name: string; color: string; avatarSet: string };
}> {
  // A routine carries its own notify setting, which decides on its failures.
  const routine = routineId
    ? await prisma.routine.findUnique({
        where: { id: routineId },
        select: { notify: true, crons: true, failurePaused: true },
      })
    : null;
  const source = await prisma.run.findFirst({
    where: {
      botId: run.botId,
      threadId: run.threadId,
      spaceId: run.spaceId,
      userId: run.userId,
    },
    select: {
      bot: { select: { id: true, name: true, color: true, avatarSet: true, notifyOnFinish: true } },
      thread: {
        select: { groupId: true, externalConversationId: true, isHome: true, userId: true },
      },
    },
  });
  if (!source) return { enabled: false, groupId: null };
  return {
    enabled: routine ? routine.notify : Boolean(source.thread.groupId || source.bot.notifyOnFinish),
    oneShot: routine ? isOneShotRoutineCrons(routine.crons) : false,
    failurePaused: routine?.failurePaused,
    groupId: source.thread.groupId,
    topicOwner: source.thread.isHome ? undefined : source.thread.userId,
    externalConversationId: source.thread.externalConversationId,
    bot: source.bot,
  };
}

export async function notifyRun(
  deps: ExecutorDeps,
  run: {
    spaceId: string;
    userId: string;
    botId: string;
    threadId: string;
    trigger: string;
    id?: string;
    clientNonce?: string | null;
    routineId?: string | null;
    sourceMessageId?: string | null;
  },
  message: NotificationMessage,
  options: { retryOnFailure?: boolean } = {},
) {
  if (isBackgroundRunTrigger(run.trigger) && message.kind !== "help" && message.kind !== "takeover")
    return;
  const org = companyWorkspaceOrg();
  if (!org && !deps.notifications && !deps.events.publishChatAlert) return;
  if (run.trigger === BACKGROUND_HELPER_TRIGGER && run.sourceMessageId) {
    const card = await deps.prisma.message.findFirst({
      where: { id: run.sourceMessageId, botId: run.botId, thread: { spaceId: run.spaceId } },
      select: { threadId: true },
    });
    if (!card) return;
    run = { ...run, threadId: card.threadId };
    message = { ...message, threadId: card.threadId };
  }
  const routineId =
    message.kind === "failure" || (org && message.kind === "completion") ? run.routineId : null;
  const notice = await runNotice(deps.prisma, run, routineId).catch((error) => {
    if (options.retryOnFailure) throw error;
    getLogger().error("notification preference lookup", error);
    return null;
  });
  if (!notice?.enabled) return;
  if (org) {
    const urgent = message.kind === "help" || message.kind === "takeover" || notice.failurePaused;
    try {
      const result = await routeRunNotice(deps, org, run, message, notice, Boolean(urgent));
      if (result === "silent") return;
      if (result) {
        message = { ...message, title: result.title, botId: result.bot.id };
        notice.bot = result.bot;
      }
    } catch (error) {
      getLogger().error("proactive run notice", error);
      if (!urgent && run.trigger !== "user") {
        if (options.retryOnFailure) throw error;
        return;
      }
      // A governance outage must never strand an existing approval or takeover.
    }
  }
  // Private topic previews stay with their owner. Shared replies reach the Space,
  // while questions, failures and bot-to-bot replies go to the person running the turn.
  const recipients = notice.topicOwner
    ? [notice.topicOwner]
    : message.kind === "completion" && run.trigger !== "bot_message"
      ? await spaceMemberIds(deps.prisma, run.spaceId).catch((error) => {
          if (options.retryOnFailure) throw error;
          getLogger().error("notification recipients", error);
          return [run.userId];
        })
      : [run.userId];
  await deliverChatNotice(deps, {
    spaceId: run.spaceId,
    recipients,
    message,
    groupId: notice.groupId,
    externalConversationId: notice.externalConversationId,
    bot: notice.bot,
    retryOnFailure: options.retryOnFailure,
  });
}

type DeliveryDeps = Pick<ExecutorDeps, "prisma" | "events" | "notifications">;
const exitSelect = {
  id: true,
  name: true,
  color: true,
  avatarSet: true,
  notifyOnFinish: true,
} as const;

// The action card is already durable. Change its sender, never its deep link.
// A personal reply is not a proactive opening: respect quiet hours without
// consuming the bot's cap or copying the conversation into a digest.
async function routeRunNotice(
  deps: DeliveryDeps,
  org: string,
  run: Parameters<typeof notifyRun>[1],
  message: NotificationMessage,
  notice: Awaited<ReturnType<typeof runNotice>>,
  urgent: boolean,
) {
  const userId = notice.topicOwner ?? run.userId;
  const actor = { org, userId, sourceBotId: run.botId, spaceId: run.spaceId };
  const now = new Date();
  const refId = run.id ?? message.runId;
  const manual = run.trigger === "user" && !urgent;
  // The initiating member's quiet hours cannot silence everyone in a shared chat.
  if (manual && notice.groupId !== null) return null;
  if (
    !urgent &&
    !manual &&
    (await membersSnoozing(deps.prisma, run.threadId, [userId])).has(userId)
  )
    return "silent" as const;
  const card =
    (message.kind === "help" || message.kind === "takeover") && refId
      ? await deps.prisma.message.findFirst({
          where: { threadId: run.threadId, runId: refId, role: "bot" },
          orderBy: { seq: "desc" },
          select: { id: true, blocks: true },
        })
      : null;
  const approval =
    card &&
    storedMessageBlocks(card).some((block) => block.kind === "ask" && block.approvalEffectId);
  return runAsSystem("route a verified run notice to its owner's proactive exit", () =>
    deps.prisma.$transaction(async (tx) => {
      const client = proactiveClient(tx);
      if (manual) {
        if (!(await proactiveReady(client))) return null;
        const settings = await userSettings(client, actor, await orgPolicy(client, org));
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { timezone: true },
        });
        return isQuietHours(now, user?.timezone ?? null, settings) ? ("silent" as const) : null;
      }
      const source =
        message.kind === "takeover"
          ? "takeover_l2"
          : message.kind === "help"
            ? approval
              ? "approval_l2"
              : "decision_l2"
            : notice.failurePaused
              ? "stuck_work_l2"
              : run.clientNonce?.startsWith(`${STRATEGIC_INITIATIVE_NONCE_PREFIX}:`)
                ? "stale_task"
                : notice.oneShot
                  ? "followup_reminder"
                  : "routine_digest";
      const snooze = urgent
        ? await tx.threadRead.findUnique({
            where: { threadId_userId: { threadId: run.threadId, userId } },
            select: { snoozedUntil: true },
          })
        : null;
      const route: { exit?: { title: string; bot: NonNullable<typeof notice.bot> } } = {};
      const result = await gateProactiveDelivery(
        client,
        {
          ...actor,
          source,
          now,
          refId,
          refKind: "run",
          dedupeKey: JSON.stringify([source, message.kind, refId ?? run.threadId, card?.id]),
          title: message.title,
          text: urgent ? message.title : message.body,
          summary: urgent ? "" : message.body,
          snoozedUntil: snooze?.snoozedUntil ?? undefined,
        },
        async (_, alert) => {
          const bot = await tx.bot.findFirstOrThrow({
            where: { id: alert.exitBotId, spaceId: alert.exitSpaceId, archivedAt: null },
            select: exitSelect,
          });
          route.exit = { title: alert.title, bot };
        },
      );
      if (urgent && (result.reason === "proactive_unavailable" || result.reason === "missing_exit"))
        return null;
      return result.tier === "L2" ? route.exit : ("silent" as const);
    }),
  );
}

// Encrypted chat history, unread state, realtime event and queue receipt are
// atomic. Only the best-effort network fanout runs after commit.
export async function persistHomeCard(
  deps: DeliveryDeps,
  tx: Prisma.TransactionClient,
  card: Card,
  kind: "completion" | "help",
) {
  const { spaceId, botId, userId, text } = card;
  const thread = await tx.thread.findFirstOrThrow({
    where: {
      spaceId,
      botId,
      isHome: true,
      archivedAt: null,
      groupId: null,
      externalConversationId: null,
      space: { memberships: { some: { userId } } },
    },
    select: { id: true, bot: { select: exitSelect } },
  });
  if (!thread.bot) throw new Error("Proactive exit has no home bot");
  const threadId = thread.id;
  const blocks = [{ kind: "text" as const, text }];
  const saved = await createThreadMessageInTransaction(tx, {
    threadId,
    botId,
    role: "bot",
    blocks,
    clientNonce: card.key,
  });
  const event = await appendEventInTransaction(tx, {
    threadId,
    spaceId,
    botId,
    type: "thread.message.created",
    payload: { messageId: saved.id, role: "bot", blocks },
  });
  const bot = thread.bot;
  return async () => {
    await bestEffort("proactive home event", deps.events.notify(threadId, event.seq));
    if (!bot.notifyOnFinish && kind === "completion") return;
    await bestEffort(
      "proactive home notification",
      deliverChatNotice(deps, {
        spaceId,
        recipients: [userId],
        groupId: null,
        bot,
        message: {
          kind,
          threadId,
          botId,
          title: displayName(bot.name, "Bot"),
          body: completionNotificationPreview(text),
        },
      }),
    );
  };
}

/**
 * Another member's message in a chat: everyone else in the Space hears about it, as they would a
 * reply. Nothing goes to the person who wrote it, or anywhere when the chat is muted.
 */
export async function notifyMemberMessage(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "notifications">,
  input: { spaceId: string; threadId: string; authorUserId: string; text: string },
) {
  if (!deps.notifications && !deps.events.publishChatAlert) return;
  const recipients = (await spaceMemberIds(deps.prisma, input.spaceId)).filter(
    (userId) => userId !== input.authorUserId,
  );
  if (!recipients.length) return;
  const [thread, author] = await Promise.all([
    deps.prisma.thread.findFirst({
      where: {
        id: input.threadId,
        spaceId: input.spaceId,
        externalConversationId: null,
        isHome: true,
      },
      select: {
        bot: {
          select: { id: true, name: true, color: true, avatarSet: true, notifyOnFinish: true },
        },
        group: {
          select: {
            name: true,
            members: {
              orderBy: [{ createdAt: "asc" }, { botId: "asc" }],
              take: 1,
              select: { botId: true },
            },
          },
        },
        groupId: true,
      },
    }),
    deps.prisma.user.findUnique({ where: { id: input.authorUserId }, select: { name: true } }),
  ]);
  const botId = thread?.bot?.id ?? thread?.group?.members[0]?.botId;
  if (!thread || !botId || (!thread.groupId && !thread.bot?.notifyOnFinish)) return;
  const chatName = thread.group?.name ?? thread.bot?.name ?? "";
  const authorName = displayName(author?.name ?? "", "Someone");
  await deliverChatNotice(deps, {
    spaceId: input.spaceId,
    recipients,
    message: {
      // Reads like a reply: new in the chat, nothing to act on.
      kind: "completion",
      title: displayName(chatName, "Chat"),
      body: completionNotificationPreview(`${authorName}: ${input.text}`),
      botId,
      threadId: input.threadId,
    },
    groupId: thread.groupId,
    bot: thread.groupId ? undefined : (thread.bot ?? undefined),
  });
}

/** Everyone in the Space. Leaving it ends their notifications from it. */
async function spaceMemberIds(prisma: PrismaClient, spaceId: string): Promise<string[]> {
  const members = await prisma.spaceMember.findMany({
    where: { spaceId },
    select: { userId: true },
  });
  return members.map((member) => member.userId);
}

/** Alerts open apps and pushes to each recipient's devices, with their own unread count. */
async function deliverChatNotice(
  deps: Pick<ExecutorDeps, "prisma" | "events" | "notifications">,
  input: {
    spaceId: string;
    recipients: string[];
    message: NotificationMessage;
    groupId: string | null;
    externalConversationId?: string | null;
    bot?: { id: string; name: string; color: string; avatarSet: string };
    retryOnFailure?: boolean;
  },
) {
  const { spaceId, message, groupId, bot } = input;
  // News in a chat waits for whoever snoozed it. Questions, takeovers and failures still reach
  // the person whose run it is: the chat is hidden, so this is how they would hear of it.
  const snoozing =
    message.kind === "completion"
      ? await membersSnoozing(deps.prisma, message.threadId, input.recipients).catch((error) => {
          // A retried delivery waits for the answer; otherwise everyone hears, rather than no one.
          if (input.retryOnFailure) throw error;
          getLogger().error("snoozed chat lookup", error);
          return new Set<string>();
        })
      : new Set<string>();
  const recipients = input.recipients.filter((userId) => !snoozing.has(userId));
  for (const userId of recipients) {
    publishChatAlert(
      deps.events,
      { spaceId, userId },
      message,
      groupId,
      input.externalConversationId,
    );
  }
  const notifications = deps.notifications;
  if (!notifications || !recipients.length) return;
  const sender = bot && (await notificationIdentity(bot));
  const deliver = async (userId: string) => {
    // The icon shows what the inbox shows: unread chats across the user's Spaces. Without a
    // count the push leaves the badge as it is.
    const badge = await countUnreadInboxChats(deps.prisma, { spaceId, userId }).catch((error) => {
      getLogger().error("unread chat count", error);
      return undefined;
    });
    return notifications
      .send(
        {
          ...message,
          ...(sender ? { sender } : {}),
          ...(groupId ? { groupId } : {}),
          ...(badge === undefined ? {} : { badge }),
        },
        {
          operationId: "notify",
          traceId: message.botId,
          spaceId,
          userId,
          botId: message.botId,
          signal: new AbortController().signal,
        },
      )
      .then(
        () => undefined,
        (error: unknown) => {
          getLogger().error("run notification", error);
          return { error };
        },
      );
  };
  // A few members at a time, so a large Space does not take the whole connection pool at once.
  const failures: Array<{ error: unknown } | undefined> = [];
  for (let start = 0; start < recipients.length; start += NOTIFY_RECIPIENTS_AT_ONCE) {
    const batch = recipients.slice(start, start + NOTIFY_RECIPIENTS_AT_ONCE);
    failures.push(...(await Promise.all(batch.map(deliver))));
  }
  const failed = failures.find((failure) => failure !== undefined);
  if (failed && input.retryOnFailure) throw failed.error;
}

/** Open apps alert from the same message. Not awaited, so it never holds up the push. */
export function publishChatAlert(
  events: Pick<ThreadEvents, "publishChatAlert"> | undefined,
  run: { spaceId: string; userId: string },
  message: NotificationMessage,
  groupId: string | null,
  /** A team-chat conversation's thread, whose page answers what its runs ask. */
  externalConversationId?: string | null,
) {
  void (async () =>
    events?.publishChatAlert?.(run.userId, {
      kind: message.kind,
      title: truncatePlainText(message.title, COMPLETION_NOTIFICATION_MAX_CHARS),
      body: truncatePlainText(message.body, COMPLETION_NOTIFICATION_MAX_CHARS),
      spaceId: run.spaceId,
      botId: message.botId,
      threadId: message.threadId,
      ...(groupId ? { groupId } : {}),
      // Only a question goes to that page: it answers asks, and only the run's own person sees it.
      ...(externalConversationId && message.kind === "help" ? { externalConversationId } : {}),
    }))().catch((error) => getLogger().error("chat alert publish", error));
}

export function runSendsFinishNotification(trigger: string): boolean {
  // A background helper's result is announced by the turn that passes it on.
  return (
    trigger !== "created" &&
    trigger !== BACKGROUND_HELPER_TRIGGER &&
    !isBackgroundRunTrigger(trigger)
  );
}

/** User-facing text for completion notifications; empty when only tool/step activity remains. */
export function completionNotificationBody(assembled: string, blocks: MessageBlock[]): string {
  if (assembled) return assembled;
  return messageBlocksText(blocks);
}

/** Push body: Markdown stripped, then truncated so a cut cannot land inside a marker. */
export function completionNotificationPreview(text: string): string {
  return truncatedPlainText(text, COMPLETION_NOTIFICATION_MAX_CHARS);
}

/** A secret card can ask for a code or a login, so the title stays generic and the label short. */
export function secretAskNotification(botName: string, label: string, runSecrets: string[]) {
  // Strip and redact before shortening so no protected value is left half-shown.
  const text = plainTextFromMarkdown(redactSecrets(label, runSecrets), { maxSource: Infinity });
  const body = truncatePlainText(
    redactSecrets(text, runSecrets),
    COMPLETION_NOTIFICATION_MAX_CHARS,
  );
  return { title: `${botName} needs an answer`, body };
}

export function completionMarksUnread(
  trigger: string,
  text: string,
  userFacingPeerReply = false,
): boolean {
  if (trigger === "bot_message") return userFacingPeerReply;
  if (isBackgroundRunTrigger(trigger)) return false;
  return (
    (trigger !== "routine" && trigger !== "reaction" && trigger !== "webhook") || Boolean(text)
  );
}

export function subagentMarksUnread(
  trigger: string,
  status: "running" | "completed" | "failed",
  userFacingPeerReply = false,
) {
  if (isBackgroundRunTrigger(trigger)) return false;
  return (
    status === "failed" ||
    (trigger === "bot_message" && userFacingPeerReply) ||
    (trigger !== "routine" && trigger !== "webhook" && trigger !== "bot_message")
  );
}
