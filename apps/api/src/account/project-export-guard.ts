import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/server";
import type { PrismaClient } from "@rakazo/db";
import { isolatedDraftMode } from "../threads/project-draft-dispatch.js";

// Whole archives have no per-project manifest yet. Never infer archive permission from
// a draft grant; use the narrowly scoped download for approved draft data.
export async function allowWholeExport(
  prisma: PrismaClient,
  userId: string,
  botId: string | null = null,
) {
  if (!isolatedDraftMode()) return;
  const trace = randomUUID();
  const denied = await prisma.$executeRaw`
    INSERT INTO torchling_governance.download_audit(trace_id,user_id,operation,reason)
    SELECT ${trace}::uuid,${userId},'bulk_export','PROJECT_MANIFEST_REQUIRED'
    WHERE EXISTS(SELECT 1 FROM torchling_governance.chat_task_grants binding
      LEFT JOIN torchling_governance.chat_dispatch d ON d.native_task_id=binding.native_task_id
      LEFT JOIN public.tasks t ON t.id=binding.native_task_id
      WHERE (d.id IS NULL AND t.id IS NULL) OR CASE WHEN ${botId}::text IS NOT NULL
      THEN COALESCE(d.bot_id,t."botId")=${botId}
      ELSE COALESCE(d.user_id,t."userId")=${userId} OR EXISTS(SELECT 1 FROM public.space_members sm
        WHERE sm."userId"=${userId} AND sm."spaceId"=COALESCE(d.space_id,t."spaceId")) END)`;
  if (denied)
    throw new ORPCError("FORBIDDEN", { message: `Project archive unavailable (${trace})` });
}
