import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { ClientError } from "@rakazo/core";
import { companyWorkspaceOrg, startPrivateWorkflow, type PrismaClient } from "@rakazo/db";

type Source = {
  org: string;
  owner_id: string;
  space_id: string;
  routine: string;
  native_run: string;
  draft: string;
  revision: number;
  active: boolean;
  grant_revision: number;
  coordinator_revision: number | null;
};
export async function dispatchRoutineWorkflows(
  db: PrismaClient,
  signal: AbortSignal,
  onError: () => void,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  while (!signal.aborted) {
    try {
      await db.$transaction(async (tx) => {
        const [s] = await tx.$queryRaw<
          Source[]
        >`SELECT l.*,r.id AS native_run,t.active,g.revision AS coordinator_revision FROM torchling_governance.workflow_routine_links l
    JOIN public.routines t ON t.id=l.routine AND t."userId"=l.owner_id AND t."spaceId"=l.space_id
    JOIN public.runs r ON r."routineId"=l.routine AND r."userId"=l.owner_id AND r."spaceId"=l.space_id AND r."botId"=t."botId"
    LEFT JOIN torchling_governance.current_private_coordinators g ON g.org=l.org AND g.owner_id=l.owner_id AND g.space_id=l.space_id AND g.bot=t."botId"
    WHERE l.org=${org} AND r.status='completed' AND r."createdAt">=l.enabled_since AND r."completedAt">=l.enabled_since AND NOT EXISTS(SELECT 1 FROM torchling_governance.workflow_routine_events e WHERE e.org=l.org AND e.native_run=r.id)
    ORDER BY r."completedAt",r.id LIMIT 1 FOR UPDATE OF l SKIP LOCKED`;
        if (!s) return;
        const [root] = await tx.$queryRaw<
          { id: string }[]
        >`WITH RECURSIVE chain(id,parent) AS (SELECT id,"retryOfRunId" FROM public.runs WHERE id=${s.native_run} UNION SELECT r.id,r."retryOfRunId" FROM public.runs r JOIN chain c ON c.parent=r.id WHERE r."userId"=${s.owner_id} AND r."spaceId"=${s.space_id} AND r."routineId"=${s.routine}) SELECT id FROM chain WHERE parent IS NULL`;
        const key = root?.id ?? s.native_run,
          id = randomUUID();
        const [prior] = await tx.$queryRaw<
          unknown[]
        >`SELECT 1 FROM torchling_governance.workflow_routine_events WHERE org=${org} AND routine=${s.routine} AND trigger_id=${key} AND instance IS NOT NULL`;
        let outcome = "已启动",
          instance: string | null = null;
        if (!root || !s.active || s.grant_revision !== s.coordinator_revision)
          outcome = "例行任务或原协调授权已失效";
        else if (prior) outcome = "该触发已处理";
        else {
          try {
            await startPrivateWorkflow(
              tx,
              org,
              { userId: s.owner_id, spaceId: s.space_id },
              { id, draft: s.draft, revision: s.revision },
            );
            instance = id;
          } catch (e) {
            if (!(e instanceof ClientError)) throw e;
            outcome = e.message;
          }
        }
        await tx.$executeRaw`INSERT INTO torchling_governance.workflow_routine_events(org,native_run,owner_id,space_id,routine,trigger_id,instance,outcome) VALUES(${org},${s.native_run},${s.owner_id},${s.space_id},${s.routine},${key},${instance}::uuid,${outcome})`;
      });
    } catch {
      if (!signal.aborted) onError();
    }
    await delay(2500, undefined, { signal }).catch(() => {});
  }
}
