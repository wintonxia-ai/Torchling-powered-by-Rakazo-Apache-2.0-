import type { Actor, BotThreadSummary } from "@rakazo/contracts";
import { ACTIVE_RUN_STATUSES, ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  activeRunSelection,
  botThreadPreviews,
  IsolationError,
  Prisma,
  primaryActiveRun,
  readStateFor,
  runAsSystemInTransaction,
  unreadFor,
} from "@rakazo/db";
import { assertTeachingSendAllowed } from "../bots/taught-skills.js";
import type { RouterContext } from "../routes/context.js";
import { isolatedDraftMode } from "./project-draft-dispatch.js";
import { checkWholeThread } from "./project-thread-history.js";
import { resolveThreadTarget } from "./thread-recipients.js";

type Target = { botId: string; threadId: string };
const MAX_ACTIVE_TOPICS = 200;
const direct = { groupId: null, helperBotId: null, externalConversationId: null };

async function summaries(
  db: PrismaClient,
  actor: Actor,
  botId: string,
  ids: string[],
): Promise<BotThreadSummary[]> {
  const threads = await db.thread.findMany({
    where: {
      ...direct,
      id: { in: ids },
      botId,
      spaceId: actor.spaceId,
      OR: [{ isHome: true }, { userId: actor.userId }],
    },
    select: {
      id: true,
      isHome: true,
      title: true,
      archivedAt: true,
      createdAt: true,
      reads: readStateFor(actor.userId),
      runs: activeRunSelection,
    },
  });
  const rows = new Map(threads.map((t) => [t.id, t]));
  const { previews, newestAt } = await botThreadPreviews(
    db,
    threads.map((t) => t.id),
  );
  return ids.map((id) => {
    const t = rows.get(id);
    if (!t) throw new IsolationError();
    return {
      id,
      botId,
      isHome: t.isHome,
      title: t.title,
      archivedAt: t.archivedAt?.toISOString() ?? null,
      preview: previews.get(id) ?? "",
      status: primaryActiveRun(t.runs)?.status ?? "idle",
      unread: unreadFor(t),
      createdAt: t.createdAt.toISOString(),
      updatedAt: (newestAt.get(id) ?? t.createdAt).toISOString(),
    };
  });
}

export async function listBotThreads(
  db: PrismaClient,
  actor: Actor,
  input: { botId: string; includeArchived?: boolean; limit?: number; cursor?: string },
) {
  const { botId, limit = 50 } = input;
  const home = await resolveThreadTarget(
    db,
    actor,
    { botId },
    { access: "read", includeArchived: true },
  );
  const visible = isolatedDraftMode()
    ? Prisma.sql`AND NOT EXISTS (SELECT FROM public.tasks task
    JOIN torchling_governance.chat_task_grants grant_row ON grant_row.native_task_id=task.id
    WHERE task."threadId"=t.id)`
    : Prisma.empty;
  // Only load/decrypt message bodies for the requested page.
  const page = await db.$queryRaw<Array<{ id: string }>>`
    WITH ranked AS (
      SELECT t.id,row_number() OVER(ORDER BY t."isHome" DESC,coalesce(m."createdAt",t."createdAt") DESC,t.id) AS pos
      FROM public.threads t LEFT JOIN LATERAL (
        SELECT "createdAt" FROM public.messages WHERE "threadId"=t.id ORDER BY seq DESC LIMIT 1
      ) m ON true
      WHERE t."spaceId"=${actor.spaceId} AND t."botId"=${botId}
        AND t."groupId" IS NULL AND t."helperBotId" IS NULL AND t."externalConversationId" IS NULL
        AND (t.id=${home.threadId} OR (NOT t."isHome" AND t."userId"=${actor.userId}))
        AND (${input.includeArchived ?? false} OR t."archivedAt" IS NULL) ${visible}
    )
    SELECT id FROM ranked WHERE ${input.cursor ?? null}::text IS NULL OR pos>(SELECT pos FROM ranked WHERE id=${input.cursor ?? null})
    ORDER BY pos LIMIT ${limit + 1}`;
  const ids = page.slice(0, limit).map((t) => t.id);
  return {
    items: await summaries(db, actor, botId, ids),
    ...(page.length > limit ? { nextCursor: ids.at(-1) } : {}),
  };
}

type Change =
  | { action: "create"; botId: string; title?: string }
  | (Target &
      ({ action: "rename"; title: string } | { action: "restore" } | { action: "archive" }));

export async function changeBotThread(db: PrismaClient, actor: Actor, input: Change) {
  const { spaceId, userId } = actor;
  const { botId, action } = input;
  const target = await resolveThreadTarget(
    db,
    actor,
    input,
    action === "restore" ? { access: "restore" } : {},
  );
  if (target.kind !== "bot" || !target.bot.thread) throw new IsolationError();
  if (action !== "create" && target.bot.thread.isHome)
    throw new ClientError(
      "BAD_REQUEST",
      action === "archive" ? "主聊天不支持归档" : "主聊天不支持此操作",
    );
  await assertTeachingSendAllowed(db, spaceId, botId);
  if (action !== "create") await checkWholeThread(db, userId, target.threadId);
  return db.$transaction(async (tx) => {
    // Serialize only management operations on this bot, including concurrent restores at the cap.
    const [bot] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.bots
      WHERE id=${botId} AND "spaceId"=${spaceId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!bot) throw new IsolationError();
    const scope = { ...direct, spaceId, botId, isHome: false };
    const current =
      action === "create"
        ? null
        : await tx.thread.findFirst({
            where: { ...scope, id: target.threadId, userId },
            select: { id: true, archivedAt: true },
          });
    if (action !== "create" && !current) throw new IsolationError();
    if (action !== "restore" && current?.archivedAt)
      throw new ClientError("CONFLICT", "该专题会话已归档，请先恢复后再继续对话");
    if (action === "archive") {
      // A send locks this row before inserting its run. Wait for that commit before checking.
      await tx.$queryRaw`SELECT id FROM public.threads WHERE id=${target.threadId} FOR UPDATE`;
      const active = await tx.run.findFirst({
        where: { threadId: target.threadId, status: { in: [...ACTIVE_RUN_STATUSES] } },
        select: { id: true },
      });
      if (active) throw new ClientError("CONFLICT", "该专题会话仍有进行中的回复，请先停止后再归档");
    }
    if (
      (action === "create" || (action === "restore" && current?.archivedAt)) &&
      (await runAsSystemInTransaction(tx, "enforce the bot-wide topic cap across members", () =>
        tx.thread.count({ where: { ...scope, archivedAt: null } }),
      )) >= MAX_ACTIVE_TOPICS
    )
      throw new ClientError("CONFLICT", "活跃专题会话已达 200 条，请先归档旧会话");
    if (action === "create")
      return tx.thread.create({
        data: { spaceId, userId, botId, isHome: false, title: input.title ?? null },
      });
    return tx.thread.update({
      where: { id: target.threadId, userId, AND: scope },
      data:
        action === "rename"
          ? { title: input.title }
          : { archivedAt: action === "archive" ? new Date() : null },
    });
  });
}

export function botThreadRoutes({ authed, deps: { prisma } }: RouterContext) {
  async function change(actor: Actor, input: Change) {
    const row = await changeBotThread(prisma, actor, input);
    return (await summaries(prisma, actor, input.botId, [row.id]))[0]!;
  }
  return {
    list: authed.threads.list.handler(({ context, input }) =>
      listBotThreads(prisma, context.actor, input),
    ),
    create: authed.threads.create.handler(({ context, input }) =>
      change(context.actor, { ...input, action: "create" }),
    ),
    rename: authed.threads.rename.handler(({ context, input }) =>
      change(context.actor, { ...input, action: "rename" }),
    ),
    restore: authed.threads.restore.handler(({ context, input }) =>
      change(context.actor, { ...input, action: "restore" }),
    ),
    archive: authed.threads.archive.handler(async ({ context, input }) => {
      const row = await changeBotThread(prisma, context.actor, { ...input, action: "archive" });
      return { ok: true as const, archivedAt: row.archivedAt!.toISOString() };
    }),
  };
}
