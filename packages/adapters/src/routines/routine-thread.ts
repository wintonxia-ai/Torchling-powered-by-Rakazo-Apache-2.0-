import type { PrismaClient } from "@rakazo/db";

/**
 * An active topic or a group where the bot is still a member. Null falls back to Home.
 * A scheduled tick and Run now both ask this, so they always pick the same chat.
 */
export async function routineGroupThreadId(
  prisma: Pick<PrismaClient, "thread">,
  routine: { threadId: string | null; spaceId: string },
  botId: string,
): Promise<string | null> {
  if (!routine.threadId) return null;
  const thread = await prisma.thread.findFirst({
    where: {
      id: routine.threadId,
      archivedAt: null,
      spaceId: routine.spaceId,
      OR: [{ botId }, { group: { archivedAt: null, members: { some: { botId } } } }],
    },
    select: { id: true },
  });
  return thread?.id ?? null;
}
