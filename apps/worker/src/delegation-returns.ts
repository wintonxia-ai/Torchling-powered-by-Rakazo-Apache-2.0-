import { abortableDelay } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  startPrivateWorkflow,
} from "@rakazo/db";

export async function returnEngineeringDelegation(db: PrismaClient, org: string) {
  return db.$transaction(async (tx) => {
    const [d] = await tx.$queryRaw<
      {
        id: string;
        uid: string;
        space: string;
        thread: string;
        initiator: string;
        executor: string;
        answer: string | null;
        state: string | null;
        status: string | null;
        task: string | null;
        visible: boolean;
      }[]
    >`SELECT d.id,d.uid,d.space,d.thread,d.initiator,d.executor,t.answer,q.state,q.terminal_status AS status,q.task_id::text AS task,
      (b."archivedAt" IS NULL AND b."spaceId"=w.space AND (p.recipients IS NULL OR h.uid=ANY(p.recipients) OR ar.applicant=h.uid)) AS visible
      FROM torchling_governance.task_delegations d JOIN torchling_governance.bot_dm_turn t ON t.seq=d.engineering_turn
      JOIN torchling_governance.bot_dm dm ON dm.id=t.conversation AND dm.org=d.org AND dm.bot=d.executor AND dm.member_id=d.uid
      JOIN torchling_governance.personal_workspaces h ON h.org=d.org AND h.uid=d.uid AND h.space=d.space AND h.main_bot=d.initiator
      JOIN public.threads th ON th.id=d.thread AND th."archivedAt" IS NULL AND th."userId"=h.uid AND th."botId"=h.main_bot AND th."spaceId"=h.space
      JOIN public.bots main ON main.id=h.main_bot AND main."archivedAt" IS NULL AND main."userId"=h.uid
      JOIN public.spaces s ON s.id=h.space AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL
      JOIN public.member m ON m."organizationId"=h.org AND m."userId"=h.uid
      JOIN public."user" u ON u.id=h.uid AND u."deactivatedAt" IS NULL
      LEFT JOIN torchling_governance.public_bot_catalog w ON w.org=h.org AND w.bot=dm.bot LEFT JOIN public.bots b ON b.id=dm.bot
      LEFT JOIN torchling_governance.representative_posts p ON p.bot=b.id LEFT JOIN torchling_governance.workspace_requests ar ON ar.id=p.request AND ar.org=h.org AND ar.state='approved' AND ar.result_id=b.id
      LEFT JOIN torchling_governance.engineering_requests q ON q.turn_seq=t.seq AND q.org=d.org AND q.bot=d.executor AND q.uid=d.uid AND q.conversation=dm.id
      WHERE d.org=${org} AND d.kind='openhands' AND d.result_message IS NULL AND (q.state IN('returned','rejected') OR (q.request_id IS NULL AND t.state IN('done','failed')))
      ORDER BY d.created_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED`;
    if (!d) return false;
    await startPrivateWorkflow.intent.checkEntry({
      kind: "delegation",
      trigger: "09",
      phase: "return",
      org,
      actor: d.uid,
      space: d.space,
      tx,
      fromBot: d.executor,
      targetBot: d.initiator,
      data: { id: d.id },
    });
    const text =
      d.visible && d.state === "returned" && d.answer
        ? d.answer
        : `工程委派未能交付可访问的成果。${d.status ?? ""}`;
    const blocks = [
      {
        kind: "bot_message_received" as const,
        fromBotId: d.executor,
        fromBotName: "OpenHands 工程网关",
        intent: "result" as const,
        text,
      },
    ];
    const message = await createThreadMessageInTransaction(tx, {
      threadId: d.thread,
      role: "user",
      blocks,
      markUnread: true,
    });
    const task = await tx.task.create({
      data: {
        spaceId: d.space,
        threadId: d.thread,
        botId: d.initiator,
        userId: d.uid,
        status: "queued",
        prompt: `请向用户汇总本次工程委派的结果。\n${text}`,
      },
    });
    const run = await tx.run.create({
      data: {
        spaceId: d.space,
        threadId: d.thread,
        botId: d.initiator,
        userId: d.uid,
        status: "queued",
        taskId: task.id,
        trigger: "bot_message",
        sourceMessageId: message.id,
      },
    });
    await tx.message.update({ where: { id: message.id }, data: { runId: run.id } });
    await appendEventInTransaction(tx, {
      spaceId: d.space,
      threadId: d.thread,
      botId: d.initiator,
      runId: run.id,
      type: "thread.message.created",
      payload: { messageId: message.id, role: "user", blocks },
    });
    await tx.$executeRaw`UPDATE torchling_governance.task_delegations SET result_message=${message.id},return_run=${run.id},returned_at=now() WHERE id=${d.id}::uuid`;
    return true;
  });
}
export async function relayEngineering(
  db: PrismaClient,
  org: string,
  signal: AbortSignal,
  log: () => void,
) {
  while (!signal.aborted) {
    try {
      if (await returnEngineeringDelegation(db, org)) continue;
    } catch {
      if (!signal.aborted) log();
    }
    await abortableDelay(1500, signal);
  }
}
