import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { PrismaClient } from "@rakazo/db";
import { isolatedDraftMode } from "./project-draft-dispatch.js";

// A thread can mix private messages and several independent project grants.
// The whole-thread RPC has no item-level manifest. Protected tasks remain
// accessible individually through the task API with their own read grant.
export async function checkWholeThread(prisma: PrismaClient, userId: string, threadId: string) {
  if (!isolatedDraftMode()) return;
  const trace = randomUUID();
  const denied = await prisma.$executeRaw`
    INSERT INTO torchling_governance.task_access_events(trace_id,native_task_id,grant_id,user_id,operation,reason)
    SELECT ${trace}::uuid,t.id,b.grant_id,${userId},'thread_history','THREAD_MANIFEST_REQUIRED'
    FROM public.tasks t JOIN torchling_governance.chat_task_grants b ON b.native_task_id=t.id
    WHERE t."threadId"=${threadId} ORDER BY t.id LIMIT 1`;
  if (denied)
    throw new ORPCError("FORBIDDEN", { message: `Project thread history unavailable (${trace})` });
}
