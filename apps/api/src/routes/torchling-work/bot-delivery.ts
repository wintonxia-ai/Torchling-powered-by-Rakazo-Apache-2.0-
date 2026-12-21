import { z } from "zod";
import { bindExecution } from "../../torchling/wave5/collab-blind-seal.js";
import { botWorkDeliveryEnabled } from "../torchling-work-binding/switch.js";
import { activePerson, candidates, isWave5, ref } from "./access.js";
import type { Context, Order, Ref } from "./model.js";
import { check, parse, permissions, submit, uuid } from "./model.js";
import { loadOrder } from "./storage.js";

const resourceId = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine((v) => !v.includes("\0"));
export const runGrant = z.strictObject({
  workId: uuid,
  runId: resourceId,
  expectedRevision: z.int32().positive(),
});
export const botSubmission = runGrant.extend({
  artifactId: resourceId,
  // For a Bot submission this is also the current work binding ticket id: the
  // delivery trigger proves the ticket/run/batch match through it.
  requestId: uuid,
  previousDeliveryId: uuid.nullable(),
  criteriaVersion: z.int32().positive(),
});
export type RunGrant = z.infer<typeof runGrant>;
export type BotSubmission = z.infer<typeof botSubmission>;
export type Delegation = { bot: Ref; runId: string; artifactId: string };

// Only native runs within the business Space can be linked. A directory entry
// gives no permission to read a public Bot's private execution or file history.
async function nativeRun(ctx: Context, work: Order, runId: string) {
  const { tx, org, spaceId, userId } = ctx;
  check(work.creator_id === userId, 403);
  const source =
    work.thread_id && work.message_id
      ? { threadId: work.thread_id, messageId: work.message_id }
      : null;
  const available = await candidates(ctx, source);
  const bot = available?.bots.find((b) => b.id === work.lead_bot_id);
  check(bot && bot.authority !== "catalog", 403);
  const {
    rows: [run],
  } = await tx.query<{ task_id: string; status: string; group_id: string | null }>(
    `SELECT r."taskId" AS task_id,r.status,t."groupId" AS group_id
      FROM torchling_governance.work_assignments a
      JOIN public.runs r ON r.id=$6 AND r."spaceId"=a.space_id AND r."botId"=a.bot_id AND r."userId"=a.granted_by
       AND r."createdAt" >= a.assigned_at AT TIME ZONE 'UTC'
      JOIN public.tasks k ON k.id=r."taskId" AND k."spaceId"=a.space_id AND k."botId"=a.bot_id
       AND k."userId"=a.granted_by AND k."threadId"=r."threadId"
      JOIN public.threads t ON t.id=r."threadId" AND t."spaceId"=a.space_id
      WHERE a.org=$1 AND a.space_id=$2 AND a.work_id=$3 AND a.granted_by=$4 AND a.bot_id=$5
        AND a.authority=$7 AND a.ai_org_id IS NOT DISTINCT FROM $8 AND a.leader_revision IS NOT DISTINCT FROM $9
        AND (($10::text IS NULL AND t."botId"=a.bot_id) OR (t.id=$10 AND t."groupId" IS NOT NULL))
      FOR SHARE OF r,k,t`,
    [
      org,
      spaceId,
      work.id,
      userId,
      bot.id,
      runId,
      bot.authority,
      bot.ai_org_id,
      bot.leader_revision,
      work.thread_id,
    ],
  );
  check(run, 403);
  return { run, bot: ref(bot) };
}

export async function bindRun(ctx: Context, data: RunGrant) {
  check(botWorkDeliveryEnabled(), 403);
  const { tx, org, spaceId, userId } = ctx;
  const work = await loadOrder(ctx, data.workId, true);
  check(work.creator_id === userId, 403);
  check(
    work.revision === data.expectedRevision &&
      permissions(work, userId, !!(await activePerson(ctx, work.reviewer_id))).canSubmit,
  );
  const { run, bot } = await nativeRun(ctx, work, data.runId);
  check(["queued", "leased", "running"].includes(run.status));
  const args = [org, spaceId, work.id, bot.id, userId, data.runId, run.task_id, work.revision];
  const saved = await tx.query(
    `INSERT INTO torchling_governance.work_run_grants
       (org,space_id,work_id,bot_id,granted_by,run_id,task_id,revision)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
    args,
  );
  if (!saved.rowCount) {
    const match = await tx.query(
      `SELECT 1 FROM torchling_governance.work_run_grants
       WHERE org=$1 AND space_id=$2 AND work_id=$3 AND bot_id=$4 AND granted_by=$5 AND run_id=$6 AND task_id=$7 AND revision=$8`,
      args,
    );
    check(match.rowCount === 1);
  }
  return { workId: work.id, runId: data.runId, revision: work.revision };
}

export async function botProof(ctx: Context, work: Order, data: BotSubmission) {
  check(botWorkDeliveryEnabled(), 403);
  const { tx, org, spaceId, userId } = ctx;
  const { requestId: bindingTicket } = data;
  // The delivery trigger requires the transaction-local proof to equal the
  // inserted request_id, which is the binding ticket the native send consumed.
  // Only a validated uuid is interpolated, so the literal cannot break out.
  check(uuid.safeParse(bindingTicket).success, 400);
  await tx.query(`SET LOCAL app.work_binding = '${bindingTicket}'`);
  const { run, bot } = await nativeRun(ctx, work, data.runId);
  check(run.status === "completed", 403);
  if (isWave5(ctx)) await bindExecution(ctx, bot.id);
  const {
    rows: [artifact],
  } = await tx.query<{ name: string; hash: string; version: number }>(
    `SELECT f.name,f.hash,f.version FROM torchling_governance.work_run_grants g
       JOIN public.artifacts f ON f."spaceId"=g.space_id AND f."runId"=g.run_id
        AND f."botId"=g.bot_id AND f."userId"=g.granted_by AND f.id=$9
        AND f."groupId" IS NOT DISTINCT FROM $10 AND f.size>0 AND f.version>0
      WHERE g.org=$1 AND g.space_id=$2 AND g.work_id=$3 AND g.bot_id=$4 AND g.granted_by=$5
        AND g.run_id=$6 AND g.task_id=$7 AND g.revision=$8 FOR SHARE OF f`,
    [
      org,
      spaceId,
      work.id,
      bot.id,
      userId,
      data.runId,
      run.task_id,
      data.expectedRevision,
      data.artifactId,
      run.group_id,
    ],
  );
  check(artifact && /^[a-f0-9]{64}$/.test(artifact.hash), 403);
  check(data.criteriaVersion === work.criteria_version);
  const { requestId, expectedRevision, previousDeliveryId, criteriaVersion, runId, artifactId } =
    data;
  return {
    delegation: { bot, runId, artifactId },
    submission: parse(submit, {
      requestId,
      expectedRevision,
      previousDeliveryId,
      criteriaVersion,
      summary: artifact.name,
      version: `v${artifact.version}`,
      evidence: `SHA-256 ${artifact.hash}`,
    }),
  };
}
