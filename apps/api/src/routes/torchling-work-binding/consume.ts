import { workBindingOrg } from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import { currentDbContext } from "@rakazo/db";
import { check, hash } from "../torchling-work/model.js";
import { botWorkDeliveryEnabled } from "./switch.js";

type Send = { text?: string; clientNonce?: string; mentions?: readonly unknown[] };
type Target =
  | { kind: "bot"; threadId: string; botId: string }
  | { kind: "group"; threadId: string; groupId: string };

/** Called under the native thread lock, before any answer, steering or send. */
export async function lockWorkSend(
  tx: Prisma.TransactionClient,
  actor: Actor,
  target: Target,
  input: Send,
  digest: string,
  recipients: readonly string[],
  active: number,
) {
  check(botWorkDeliveryEnabled(), 403);
  const org = workBindingOrg();
  const { spaceId, userId } = actor;
  const tenant = currentDbContext();
  check(
    org && tenant?.kind === "tenant" && tenant.spaceId === spaceId && tenant.userId === userId,
    403,
  );
  const botId = target.kind === "bot" ? target.botId : input.mentions?.[0];
  const groupId = target.kind === "group" ? target.groupId : null;
  const { threadId } = target;
  check(
    typeof botId === "string" && recipients.length === 1 && recipients[0] === botId && active === 0,
  );
  check(
    input.clientNonce && input.text && !threadId.startsWith("tlt_") && !groupId?.startsWith("tlg_"),
    403,
  );
  const [ticket] = await tx.$queryRaw<{ id: string }[]>`
    SELECT t.id FROM torchling_governance.work_binding_tickets t
    CROSS JOIN LATERAL torchling_governance.work_binding_scope(
      t.org,t.space_id,t.work_id,t.revision,t.bot_id,t.thread_id,t.group_id,${GROUP_MEMBER_MIN}::int) s
    WHERE t.ticket_digest=${digest} AND t.org=${org} AND t.space_id=${spaceId} AND t.creator_id=${userId}
      AND t.bot_id=${botId} AND t.thread_id=${threadId} AND t.group_id IS NOT DISTINCT FROM ${groupId}::text
      AND t.client_nonce=${input.clientNonce}::uuid AND t.text_digest=${hash(input.text)}
      AND clock_timestamp()<t.confirmed_at+interval '5 minutes'
      AND NOT EXISTS (SELECT 1 FROM torchling_governance.work_run_bindings b WHERE b.ticket_id=t.id)
      AND NOT EXISTS (SELECT 1 FROM public.messages m WHERE m."threadId"=t.thread_id AND m."clientNonce"=t.client_nonce::text)
      AND NOT EXISTS (SELECT 1 FROM public.pruned_message_nonces p WHERE p."threadId"=t.thread_id AND p."clientNonce"=t.client_nonce::text)`;
  check(ticket);
  // The closure cannot escape the interactive transaction or bind a replayed run.
  return async (messageId: string, run: { id: string; taskId: string }) => {
    check(workBindingOrg() === org, 403);
    const count = await tx.$executeRaw`
      WITH granted AS (
        INSERT INTO torchling_governance.work_run_grants
          (org,space_id,work_id,bot_id,granted_by,run_id,task_id,revision)
        SELECT t.org,t.space_id,t.work_id,t.bot_id,t.creator_id,r.id,k.id,t.revision
        FROM torchling_governance.work_binding_tickets t
        JOIN public.runs r ON r.id=${run.id} AND r."spaceId"=t.space_id AND r."botId"=t.bot_id
          AND r."threadId"=t.thread_id AND r."userId"=t.creator_id AND r.trigger='user' AND r.status='queued'
          AND r."retryOfRunId" IS NULL AND r."delegatedFromRunId" IS NULL AND r."routineId" IS NULL
        JOIN public.tasks k ON k.id=${run.taskId} AND k.id=r."taskId" AND k."spaceId"=t.space_id
          AND k."botId"=t.bot_id AND k."userId"=t.creator_id AND k."threadId"=t.thread_id AND k.status='queued'
        JOIN public.messages m ON m.id=${messageId} AND m.id=r."sourceMessageId" AND m."runId"=r.id
          AND m."threadId"=t.thread_id AND m."authorUserId"=t.creator_id AND m.role='user'
          AND m."clientNonce"=t.client_nonce::text
        WHERE t.id=${ticket.id}::uuid AND t.ticket_digest=${digest}
          AND clock_timestamp()<t.confirmed_at+interval '5 minutes'
        RETURNING org,space_id,granted_by,run_id,task_id
      )
      INSERT INTO torchling_governance.work_run_bindings
        (ticket_id,org,space_id,creator_id,run_id,task_id,message_id)
      SELECT ${ticket.id}::uuid,org,space_id,granted_by,run_id,task_id,${messageId} FROM granted
      ON CONFLICT DO NOTHING`;
    check(count === 1);
  };
}
