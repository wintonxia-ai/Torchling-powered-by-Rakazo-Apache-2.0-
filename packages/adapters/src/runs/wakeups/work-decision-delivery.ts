import { randomUUID } from "node:crypto";
import type { BackgroundJobPayloads, JobPublisher } from "@rakazo/adapter-kit";
import type { WorkDecisionRecord } from "@rakazo/contracts";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  appendEventInTransaction,
  createThreadMessageInTransaction,
  runAsTenant,
} from "@rakazo/db";
import { decisionContinuationPrompt } from "../assembly/continuation.prompt.js";
import { wakeRun } from "./wake-run.js";

type Payload = BackgroundJobPayloads["work_decision.deliver"];
type Decision = Pick<
  WorkDecisionRecord,
  | "decisionId"
  | "workItemId"
  | "question"
  | "selectedOptionIndex"
  | "customReply"
  | "answeredBy"
  | "answeredAt"
  | "options"
  | "taskNo"
  | "orgId"
  | "spaceId"
  | "receiptMessageId"
  | "continuationRunId"
> & {
  source: { threadId: string; botId: string };
  creator: string;
  lead: string;
  resume: boolean;
  active: boolean;
};

export async function deliverWorkDecisionJob(
  deps: { prisma: PrismaClient; jobs: JobPublisher },
  payload: Payload,
) {
  const { decisionId, spaceId, orgId, actorUserId } = payload;
  const { prisma, jobs } = deps;
  const scoped = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    runAsTenant({ userId: actorUserId, spaceId }, () =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL ROLE rakazo_app`;
        await tx.$queryRaw`SELECT set_config('app.org_id',${orgId},true),set_config('app.space_id',${spaceId},true),
        set_config('app.user_id',${actorUserId},true),set_config('app.rls_bypass','off',true)`;
        return work(tx);
      }),
    );
  const [d] = await scoped(
    (tx) => tx.$queryRaw<Decision[]>`
    SELECT wd.org_id "orgId",wd.space_id "spaceId",wd.decision_id "decisionId",wd.work_item_id "workItemId",
      wd.question,wd.selected_option_index "selectedOptionIndex",wd.custom_reply "customReply",
      wd.answered_by "answeredBy",to_jsonb(wd.answered_at) "answeredAt",wd.options_jsonb options,
      jsonb_build_object('threadId',wd.source_thread_id,'botId',wd.requester_bot_id) source,
      w.creator_id creator,w.lead_bot_id lead,coalesce(e.task_no,s.display_code,'') "taskNo",
      wd.resume_intended AS resume,receipt.ref_id "receiptMessageId",followup.ref_id "continuationRunId",
      (w.state IN ('open','returned') AND w.showcase_archived_at IS NULL AND
       (wd.workflow_run_id IS NULL OR EXISTS(SELECT FROM torchling_governance.a_cross_org_workflow_runs r
         WHERE r.org=wd.org_id AND r.id=wd.workflow_run_id AND r.state='running'))) active
    FROM torchling_governance.a_w5_work_decisions wd
    JOIN torchling_governance.work_orders w ON w.org=wd.org_id AND w.space_id=wd.space_id AND w.id=wd.work_item_id
    LEFT JOIN torchling_governance.a_w5_work_extensions e ON e.org=w.org AND e.space_id=w.space_id AND e.work_id=w.id
    LEFT JOIN torchling_governance.a_w5_serial_registry s ON s.org=w.org AND s.space_id=w.space_id AND s.object_id=w.id AND s.object_type='task' AND s.status='active'
    LEFT JOIN torchling_governance.a_w5_work_decision_deliveries receipt ON receipt.decision_id=wd.decision_id AND receipt.kind='thread_receipt'
    LEFT JOIN torchling_governance.a_w5_work_decision_deliveries followup ON followup.decision_id=wd.decision_id AND followup.kind='continuation_run'
    WHERE wd.org_id=${orgId} AND wd.space_id=${spaceId} AND wd.decision_id=${decisionId}::uuid
      AND wd.status='answered' AND wd.answered_by=${actorUserId}`,
  );
  if (!d || (d.receiptMessageId && (!d.resume || d.continuationRunId)) || !d.active) return;
  const { creator, lead } = d;
  const resume = d.resume && !d.continuationRunId;
  const receipt = await scoped(async (tx) => {
    // Recheck under the parent lock after the first read. Never resume past a newer question.
    const [eligible] = await tx.$queryRaw<{ clear: boolean }[]>`SELECT NOT EXISTS(
      SELECT FROM torchling_governance.a_w5_work_decisions pending
      WHERE pending.org_id=w.org AND pending.space_id=w.space_id AND pending.work_item_id=w.id AND pending.status='open'
    ) AS clear FROM torchling_governance.work_orders w
    JOIN torchling_governance.a_w5_work_decisions wd ON wd.org_id=w.org AND wd.space_id=w.space_id AND wd.work_item_id=w.id
    WHERE wd.decision_id=${decisionId}::uuid AND wd.answered_by=${actorUserId} AND w.org=${orgId} AND w.space_id=${spaceId}
    AND w.state IN ('open','returned') AND w.showcase_archived_at IS NULL
    AND (wd.workflow_run_id IS NULL OR EXISTS(SELECT FROM torchling_governance.a_cross_org_workflow_runs r
        WHERE r.org=w.org AND r.id=wd.workflow_run_id AND r.state='running')) FOR UPDATE OF w`;
    if (!eligible) return null;
    const threadId = d.source.threadId;
    const selectedOption = d.selectedOptionIndex === null ? null : d.options[d.selectedOptionIndex];
    const payload = {
      decisionId,
      workItemId: d.workItemId,
      taskNo: d.taskNo,
      question: d.question,
      selectedOptionIndex: d.selectedOptionIndex,
      selectedOption,
      customReply: d.customReply,
      answeredBy: d.answeredBy,
      answeredAt: d.answeredAt,
    };
    const trigger = "follow_up";
    const clientNonce = "decision-resume:" + decisionId;
    const receiptNonce = "decision-receipt:" + decisionId;

    // Serialize concurrent replays on the conversation before looking up either nonce.
    const [source] = await tx.$queryRaw<{ id: string }[]>`SELECT t.id FROM public.threads t
 JOIN public.bots b ON b.id=${lead} AND b."spaceId"=t."spaceId" AND b."archivedAt" IS NULL
 JOIN public.member m ON m."userId"=${creator} AND m."organizationId"=${d.orgId}
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE t.id=${threadId} AND t."spaceId"=${spaceId} AND t."botId"=${d.source.botId}
 AND t."groupId" IS NULL AND t."externalConversationId" IS NULL FOR UPDATE OF t`;
    if (!source) throw new Error("Decision source no longer available");
    let message = await tx.message.findUnique({
      where: { threadId_clientNonce: { threadId, clientNonce: receiptNonce } },
      select: { id: true },
    });
    if (!message) {
      const blocks = [
        { kind: "text" as const, text: "已拍板：" + (selectedOption?.label ?? "自定义指示") },
      ];
      message = await createThreadMessageInTransaction(tx, {
        threadId,
        role: "system",
        blocks,
        clientNonce: receiptNonce,
      });
      await appendEventInTransaction(tx, {
        spaceId,
        threadId,
        botId: d.source.botId,
        type: "thread.message.created",
        payload: { messageId: message.id, role: "system", blocks, decision: payload },
      });
    }
    let runId: string | null = null;
    if (resume && eligible.clear) {
      const existing = await tx.run.findUnique({
        where: { spaceId_clientNonce: { spaceId, clientNonce } },
        select: { id: true, threadId: true, sourceMessageId: true },
      });
      if (existing && (existing.threadId !== threadId || existing.sourceMessageId !== message.id))
        throw new Error("Invalid decision continuation");
      if (existing) runId = existing.id;
      else {
        const owner = { spaceId, userId: creator, threadId, botId: lead };
        const prompt = decisionContinuationPrompt(trigger, clientNonce, payload);
        if (!prompt) throw new Error("Invalid decision continuation");
        const task = await tx.task.create({ data: { ...owner, prompt, status: "queued" } });
        const run = await tx.run.create({
          data: {
            ...owner,
            taskId: task.id,
            status: "queued",
            trigger,
            clientNonce,
            sourceMessageId: message.id,
          },
          select: { id: true },
        });
        runId = run.id;
      }
    }
    return { runId, receiptMessageId: message.id };
  });
  if (!receipt) return;
  if (receipt.runId) await wakeRun(jobs, receipt.runId);
  await scoped(async (tx) => {
    for (const [kind, id] of [
      ["thread_receipt", receipt.receiptMessageId],
      ["continuation_run", receipt.runId],
    ] as const) {
      if (id)
        await tx.$executeRaw`INSERT INTO torchling_governance.a_w5_work_decision_deliveries
        (delivery_id,org_id,space_id,decision_id,kind,ref_id,actor_user_id)
        VALUES(${randomUUID()}::uuid,${orgId},${spaceId},${decisionId}::uuid,${kind},${id},${actorUserId})
        ON CONFLICT(decision_id,kind) DO NOTHING`;
    }
  });
}
