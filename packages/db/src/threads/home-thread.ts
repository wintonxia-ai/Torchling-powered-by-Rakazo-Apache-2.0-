import type { Prisma } from "../database/client.js";

export const homeThreadInclude = {
  threads: { where: { isHome: true }, take: 1 },
} as const;

export function homeThreadSelect<const S extends Prisma.ThreadSelect>(select: S) {
  return { threads: { ...homeThreadInclude.threads, select } };
}

export function homeThreadOf<T>(bot: { threads: readonly T[] } | null | undefined): T | null {
  return bot?.threads[0] ?? null;
}

/** Normalize only queries using the Home filter, never a general thread list. */
export function withHomeThread<T extends { threads: unknown[] }>(bot: T) {
  const { threads, ...rest } = bot;
  return { ...rest, thread: homeThreadOf<T["threads"][number]>({ threads }) };
}

export async function ensureHomeThread(
  tx: Pick<Prisma.TransactionClient, "thread">,
  input: { botId: string; spaceId: string; userId: string },
) {
  const where = { botId: input.botId, spaceId: input.spaceId, isHome: true };
  const existing = await tx.thread.findFirst({ where });
  if (existing) return existing;
  // ON CONFLICT DO NOTHING keeps the caller's transaction usable if another writer wins.
  await tx.thread.createMany({ data: [{ ...input, isHome: true }], skipDuplicates: true });
  return tx.thread.findFirstOrThrow({ where });
}
