import type { Actor, GroupMember, MessageBlock } from "@rakazo/contracts";
import { GROUP_MEMBER_MIN, resolveBotAvatarSet } from "@rakazo/contracts";
import {
  ClientError,
  isConversationalRun,
  mentionedGroupBotIds,
  QUEUE_HOLDING_RUN_STATUSES,
  resolveGroupTargetBotIds,
  runReadsThreadHistory,
} from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  companyWorkspaceOrg,
  connectionIn,
  createGroupRepos,
  createRepos,
  eligibleWaitingTextAnswer,
  IsolationError,
  lockSpaceGroup,
  spaceIsShared,
} from "@rakazo/db";
import type { ImageAdmissionRun } from "./thread-image-admission.js";
import { assertThreadImageInput } from "./thread-image-admission.js";

export type ThreadTarget =
  | {
      kind: "bot";
      botId: string;
      threadId: string;
      bot: Awaited<ReturnType<ReturnType<typeof createRepos>["getBot"]>>;
    }
  | {
      kind: "group";
      groupId: string;
      threadId: string;
      groupName: string;
      // A member's status changes with thread events, so the snapshot reads it with its cursor.
      members: Omit<GroupMember, "status">[];
      memberBotIds: string[];
    };

export const STEERABLE_RUN_STATUSES = new Set<string>(QUEUE_HOLDING_RUN_STATUSES);
/**
 * An answer steers the waiting run it resumes when the model must see its image, or when the run
 * reads no thread history and would otherwise never get the attachment.
 */
export function answerSteersRun(
  run: { trigger?: string | null },
  attachments: MessageBlock[],
  imageHandling: "confirm" | "file" | undefined,
) {
  return (
    (imageHandling === "confirm" && attachments.some((block) => block.kind === "image")) ||
    (attachments.length > 0 && !runReadsThreadHistory(run.trigger))
  );
}

/** Background work holds pending steering; paused cards never hold the queue. */
export function steersUserMessage(run: { status: string; trigger?: string | null }) {
  return STEERABLE_RUN_STATUSES.has(run.status) && isConversationalRun(run.trigger);
}

/** A run acts with its sender's accounts, so only that person's messages may steer it. */
export function steersMessageFrom(
  run: { status: string; trigger?: string | null; userId: string },
  actor: Actor,
) {
  return steersUserMessage(run) && run.userId === actor.userId;
}

export type MentionTargetInput =
  | string
  | { kind: "bot" | "group" | "routine" | "connector"; id: string };

export function splitMentionTargets(mentions: MentionTargetInput[] | undefined) {
  const botMentionIds = new Set<string>();
  const groupMentionIds = new Set<string>();
  const routineMentionIds = new Set<string>();
  const connectorMentionIds = new Set<string>();
  for (const mention of mentions ?? []) {
    if (typeof mention === "string") {
      botMentionIds.add(mention);
      continue;
    }
    if (mention.kind === "bot") botMentionIds.add(mention.id);
    if (mention.kind === "group") groupMentionIds.add(mention.id);
    if (mention.kind === "routine") routineMentionIds.add(mention.id);
    if (mention.kind === "connector") connectorMentionIds.add(mention.id);
  }
  return {
    botMentionIds: [...botMentionIds],
    groupMentionIds: [...groupMentionIds],
    routineMentionIds: [...routineMentionIds],
    connectorMentionIds: [...connectorMentionIds],
  };
}

export async function resolveOwnedConnectorDisplayNames(
  tx: Prisma.TransactionClient,
  actor: Actor,
  connectionIds: string[],
) {
  if (!connectionIds.length) return [];
  const rows = await tx.connection.findMany({
    where: {
      id: { in: connectionIds },
      ...connectionIn(actor),
      status: "connected",
    },
    select: { id: true, displayName: true },
  });
  if (rows.length !== connectionIds.length) throw new IsolationError();
  const byId = new Map(rows.map((row) => [row.id, row.displayName]));
  return connectionIds.map((id) => byId.get(id) ?? "connector");
}

export async function lockAndLoadGroupMembers(
  tx: Prisma.TransactionClient,
  actor: Actor,
  target: Extract<ThreadTarget, { kind: "group" }>,
) {
  await lockSpaceGroup(tx, actor, target.groupId);
  const group = await tx.chatGroup.findFirst({
    where: {
      id: target.groupId,
      spaceId: actor.spaceId,
      archivedAt: null,
      thread: { id: target.threadId },
    },
    include: {
      members: {
        where: { bot: { archivedAt: null } },
        include: { bot: { select: { id: true, name: true, color: true, avatarSet: true } } },
        orderBy: [{ createdAt: "asc" }, { botId: "asc" }],
      },
    },
  });
  if (!group || group.members.length < GROUP_MEMBER_MIN) throw new IsolationError();
  return group.members.map((member) => ({
    botId: member.bot.id,
    name: member.bot.name,
    color: member.bot.color,
    avatarSet: resolveBotAvatarSet(member.bot.avatarSet),
  }));
}

/**
 * The members a group send wakes. A message that names nobody and replies to a member's message
 * goes to that member alone; one that names nobody and replies to no member reaches everyone,
 * and `namesNobody` then lets each member stay silent.
 */
export function groupSendTargets(
  members: Array<{ botId: string; name: string }>,
  input: { text?: string; mentions?: MentionTargetInput[] },
  replied: string | undefined,
) {
  const targeting = {
    text: input.text ?? "",
    members: members.map((member) => ({ id: member.botId, name: member.name })),
    explicitMentions: splitMentionTargets(input.mentions).botMentionIds,
  };
  const named = mentionedGroupBotIds(targeting).length > 0;
  if (!named && replied && members.some((member) => member.botId === replied)) {
    return { botIds: [replied], namesNobody: false };
  }
  return { botIds: resolveGroupTargetBotIds(targeting), namesNobody: !named };
}

/** The bot whose message a send replies to, if any. */
export async function replyParentBotId(
  prisma: Pick<PrismaClient, "message">,
  target: { threadId: string },
  input: { replyToMessageId?: string; replyQuotes?: Array<{ messageId: string }> },
): Promise<string | undefined> {
  const id = input.replyToMessageId ?? input.replyQuotes?.[0]?.messageId;
  if (!id) return undefined;
  const reply = await prisma.message.findFirst({
    where: { id, threadId: target.threadId, role: "bot" },
    select: { botId: true },
  });
  return reply?.botId ?? undefined;
}

/** The bots a send wakes: the bot itself, or the group members it names (else every member). */
export function sendTargetBotIds(
  target:
    | { kind: "bot"; botId: string }
    | { kind: "group"; members: Array<{ botId: string; name: string }> },
  input: { text?: string; mentions?: MentionTargetInput[] },
  replied?: string,
): string[] {
  if (target.kind === "bot") return [target.botId];
  return groupSendTargets(target.members, input, replied).botIds;
}

export async function resolveThreadTarget(
  prisma: PrismaClient,
  actor: Actor,
  input: { botId?: string; groupId?: string; threadId?: string },
  options: { includeArchived?: boolean; access?: "read" | "restore" } = {},
): Promise<ThreadTarget> {
  const repos = createRepos(prisma);
  const groupRepos = createGroupRepos(prisma);
  if (input.groupId && (input.botId || input.threadId)) throw new IsolationError();
  if (input.botId) {
    const bot = await repos.getBot(actor, input.botId, options);
    const home = bot.thread;
    if (
      !home ||
      home.spaceId !== actor.spaceId ||
      home.botId !== bot.id ||
      home.groupId !== null ||
      home.helperBotId !== null ||
      home.externalConversationId !== null
    )
      throw new IsolationError();
    const org = companyWorkspaceOrg();
    const write = options.access !== "read";
    let project = false;
    if (org) {
      const [access] = await prisma.$queryRaw<{ kind: string }[]>`
        SELECT v.kind FROM torchling_governance.visible_workspaces(${org},${actor.userId}) v
        WHERE v.id=${actor.spaceId} AND v.kind IN ('private','ai-organization','project')
          AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_catalog c WHERE c.org=${org} AND c.bot=${bot.id})
          AND NOT EXISTS (SELECT FROM torchling_governance.public_bot_resource_spaces r WHERE r.bot=${bot.id})
          AND (v.kind<>'project' OR (
            torchling_governance.bot_access_workspace(${org},${actor.userId},${bot.id},v.id)=v.id
            AND (NOT ${write} OR NOT torchling_governance.project_read_only(${org},v.id))))`;
      if (!access || (access.kind !== "project" && bot.userId !== actor.userId))
        throw new IsolationError();
      project = access.kind === "project";
    }
    // Existing shared Spaces share Home. Personal topics always belong to their creator.
    if (
      home.userId !== actor.userId &&
      (home.userId !== bot.userId ||
        (!project && !(await spaceIsShared(prisma, actor.spaceId))) ||
        !(await prisma.spaceMember.findUnique({
          where: { spaceId_userId: { spaceId: actor.spaceId, userId: actor.userId } },
          select: { id: true },
        })))
    )
      throw new IsolationError();
    const thread =
      input.threadId === undefined
        ? home
        : await prisma.thread.findFirst({
            where: {
              id: input.threadId,
              botId: bot.id,
              spaceId: actor.spaceId,
              groupId: null,
              helperBotId: null,
              externalConversationId: null,
              ...(input.threadId === home.id
                ? { isHome: true, userId: home.userId }
                : { isHome: false, userId: actor.userId }),
            },
          });
    if (!thread) throw new IsolationError();
    if (write && bot.archivedAt) throw new IsolationError();
    if (thread.archivedAt && write && options.access !== "restore")
      throw new ClientError("CONFLICT", "该专题会话已归档，请先恢复后再继续对话");
    return { kind: "bot", botId: bot.id, threadId: thread.id, bot: { ...bot, thread } };
  }
  if (input.groupId) {
    const group = await groupRepos.getGroupTarget(actor, input.groupId);
    if (!group.thread) throw new IsolationError();
    const members = group.members.map((member) => ({
      botId: member.bot.id,
      name: member.bot.name,
      color: member.bot.color,
      avatarSet: resolveBotAvatarSet(member.bot.avatarSet),
    }));
    return {
      kind: "group",
      groupId: group.id,
      threadId: group.thread.id,
      groupName: group.name,
      members,
      memberBotIds: members.map((member) => member.botId),
    };
  }
  throw new IsolationError();
}

export async function threadHead(prisma: PrismaClient, target: ThreadTarget) {
  const latest = await prisma.event.findFirst({
    where: { threadId: target.threadId },
    orderBy: { seq: "desc" },
    select: { seq: true },
  });
  return { threadId: target.threadId, cursor: latest?.seq ?? -1 };
}

/**
 * Admit a confirmed image against the model each recipient run will use: the waiting runs this
 * text answers, otherwise the run that would take it as steering, otherwise the bot's default.
 */
export async function assertImageRecipients(
  tx: Prisma.TransactionClient,
  actor: Actor,
  target: { threadId: string },
  text: string | undefined,
  attachmentBlocks: MessageBlock[],
  recipient: {
    botId: string;
    runs: Array<ImageAdmissionRun & { id: string; userId: string }>;
    imageAdmission: Parameters<typeof assertThreadImageInput>[5];
    /** The quote the send resolved, so image admission picks the run the text itself answers. */
    replyToMessageId?: string;
  },
) {
  if (!attachmentBlocks.some((block) => block.kind === "image")) return;
  const { botId, runs } = recipient;
  const answered = [];
  for (const run of runs.filter(
    (run) => run.status === "waiting_input" && run.userId === actor.userId,
  )) {
    const eligible = await eligibleWaitingTextAnswer(tx, {
      spaceId: actor.spaceId,
      threadId: target.threadId,
      runId: run.id,
      answeredByUserId: actor.userId,
      answer: text ?? "",
      ...(recipient.replyToMessageId ? { replyToMessageId: recipient.replyToMessageId } : {}),
    });
    if (eligible) answered.push(run);
  }
  // Another person's run never takes this message: it starts or steers the sender's own run,
  // so only their runs can decide which model the image must suit.
  const own = runs.filter((run) => run.userId === actor.userId);
  const current =
    own.find(steersUserMessage) ?? own.find((run) => STEERABLE_RUN_STATUSES.has(run.status));
  for (const run of answered.length ? answered : [current]) {
    await assertThreadImageInput(
      tx as unknown as PrismaClient,
      actor,
      botId,
      attachmentBlocks,
      run && (isConversationalRun(run.trigger) || run.status === "waiting_input") ? run : undefined,
      recipient.imageAdmission,
    );
  }
}

/** Intent changes the message representation, never the owned artifact. */
export function sendAttachmentBlocks(
  blocks: Extract<MessageBlock, { kind: "image" | "file" }>[],
  artifacts: Array<{ id: string; size: number }>,
  handling: "confirm" | "file" | undefined,
): Extract<MessageBlock, { kind: "image" | "file" }>[] {
  return blocks.map((block) => {
    if (block.kind !== "image") return block;
    if (handling === "file")
      return {
        ...block,
        kind: "file",
        size: artifacts.find((artifact) => artifact.id === block.artifactId)!.size,
      };
    return handling === "confirm" ? { ...block, imageHandling: "confirm" } : block;
  });
}
