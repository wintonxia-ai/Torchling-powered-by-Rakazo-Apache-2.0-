import type { Actor } from "@rakazo/contracts";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import { IsolationError } from "@rakazo/db";

import { resolveThreadTarget } from "../threads/thread-recipients.js";
export type BotThreadDeps = {
  prisma: PrismaClient;
  events: ThreadEvents;
};

export async function requireBotThread(
  deps: BotThreadDeps,
  actor: Actor,
  botId: string,
  threadId?: string,
) {
  const target = await resolveThreadTarget(deps.prisma, actor, { botId, threadId });
  if (target.kind !== "bot" || !target.bot.thread) throw new IsolationError();
  return { bot: target.bot, thread: target.bot.thread };
}
