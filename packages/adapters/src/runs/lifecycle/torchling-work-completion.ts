import { createHash, randomUUID } from "node:crypto";
import { GROUP_MEMBER_MIN, MessageBlock } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { ContentEncryption, Pool, PoolClient, PrismaClient } from "@rakazo/db";
import {
  ciphertextKeyId,
  companyWorkspaceOrg,
  contentEncryptionOf,
  currentDbContext,
  encryptText,
  readMessageBlocks,
} from "@rakazo/db";
import type { ExecutorDeps } from "../executor/executor-deps.js";

/** A refusal the caller can act on: controlled Bot delivery was not enabled. */
export class WorkDeliveryDisabledError extends ClientError {
  constructor() {
    super("FORBIDDEN", "Controlled Bot delivery is disabled", "BOT_WORK_DELIVERY_DISABLED");
  }
}

/**
 * Runtime master switch for controlled native Bot work delivery. It is off
 * unless the deployment explicitly sets `TORCHLING_BOT_WORK_DELIVERY=1`, so a
 * local demo, a copied environment file or a missing variable never writes a
 * delegated delivery. Reading it per callback also lets an operator revoke it
 * without restarting the worker.
 */
export function botWorkDeliveryEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return env.TORCHLING_BOT_WORK_DELIVERY === "1";
}

export function workBindingOrg() {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.TORCHLING_ISOLATED_DRAFTS !== "1" ||
    process.env.TORCHLING_ISOLATED_WORK_BINDING !== "1"
  )
    return undefined;
  const org = companyWorkspaceOrg();
  return org?.trim() && org.trim() === org ? org : undefined;
}

type Completed = Parameters<NonNullable<ExecutorDeps["onNativeRunCompleted"]>>[0];
type Scope = {
  work_id: string;
  revision: number;
  request_id: string;
  group_id: string | null;
  creator_name: string;
  reviewer_id: string;
  reviewer_name: string;
  bot_name: string;
  criteria_version: number;
  previous_id: string | null;
  batch_no: number;
};
type Artifact = { id: string; name: string; version: number; hash: string };

// Attachment tools commit their own Bot messages before the final reply. Only
// a single unambiguous published file from the successful attempt can be used.
async function publishedArtifact(
  tx: PoolClient,
  content: ContentEncryption | undefined,
  run: Completed,
  userId: string,
  groupId: string | null,
) {
  const { rows } = await tx.query<{ id: string; threadId: string; blocks: unknown }>(
    `SELECT m.id,m."threadId",m.blocks FROM public.messages m
     JOIN public.attempts a ON a.id=$4 AND a."runId"=m."runId"
     WHERE m."runId"=$1 AND m."threadId"=$2 AND m."botId"=$3 AND m.role='bot'
       AND m."createdAt" BETWEEN a."startedAt" AND a."finishedAt"
     FOR SHARE OF m`,
    [run.runId, run.threadId, run.botId, run.attemptId],
  );
  const ids = new Set<string>();
  for (const message of content ? await content.openRows("Message", rows) : rows) {
    const { blocks, intact } = readMessageBlocks(message);
    if (!intact) return;
    for (const block of blocks) {
      if (block.kind !== "file" && block.kind !== "image") continue;
      const parsed = MessageBlock.safeParse(block);
      if (!parsed.success || (parsed.data.kind !== "file" && parsed.data.kind !== "image")) return;
      ids.add(parsed.data.artifactId);
    }
  }
  if (ids.size !== 1) return;
  const {
    rows: [file],
  } = await tx.query<Artifact>(
    `SELECT f.id,f.name,f.version,f.hash FROM public.artifacts f
     JOIN public.attempts a ON a.id=$7 AND a."runId"=f."runId"
     WHERE f.id=$1 AND f."runId"=$2 AND f."spaceId"=$3 AND f."userId"=$4 AND f."botId"=$5
       AND f."groupId" IS NOT DISTINCT FROM $6 AND f."createdAt" BETWEEN a."startedAt" AND a."finishedAt"
       AND f."meetingSessionId" IS NULL AND NOT f.standalone AND f."clientNonce" IS NULL
       AND f.size>0 AND f.version>0 AND length(trim(f."storageKey"))>0
     FOR SHARE OF f`,
    [[...ids][0], run.runId, run.spaceId, userId, run.botId, groupId, run.attemptId],
  );
  if (file?.name.trim() && file.name.length <= 4000 && /^[a-f0-9]{64}$/.test(file.hash))
    return file;
}

const digest = (...fields: unknown[]) =>
  createHash("sha256").update(JSON.stringify(fields)).digest("hex");

async function deliver(
  tx: PoolClient,
  content: ContentEncryption | undefined,
  org: string,
  userId: string,
  run: Completed,
) {
  const { spaceId, threadId, botId, runId, taskId, attemptId, leaseFence } = run;
  const {
    rows: [scope],
  } = await tx.query<Scope>(
    `SELECT t.work_id,t.revision,t.id AS request_id,t.group_id,s.*
     FROM torchling_governance.work_run_bindings b
     JOIN torchling_governance.work_binding_tickets t ON t.id=b.ticket_id AND t.org=b.org
       AND t.space_id=b.space_id AND t.creator_id=b.creator_id
     JOIN torchling_governance.work_run_grants g ON g.run_id=b.run_id AND g.task_id=b.task_id
       AND g.org=t.org AND g.space_id=t.space_id AND g.granted_by=t.creator_id
       AND g.work_id=t.work_id AND g.bot_id=t.bot_id AND g.revision=t.revision
     JOIN public.runs r ON r.id=b.run_id AND r."taskId"=b.task_id AND r."threadId"=t.thread_id
       AND r."spaceId"=t.space_id AND r."botId"=t.bot_id AND r."userId"=t.creator_id
       AND r."sourceMessageId"=b.message_id AND r.status='completed' AND r.trigger='user'
       AND r."retryOfRunId" IS NULL AND r."delegatedFromRunId" IS NULL AND r."routineId" IS NULL
     JOIN public.tasks k ON k.id=r."taskId" AND k."spaceId"=t.space_id AND k."userId"=t.creator_id
       AND k."threadId"=t.thread_id AND k."botId"=t.bot_id AND k.status='completed'
     JOIN public.attempts a ON a."runId"=r.id AND a.status='completed' AND a.fence=r."leaseFence"
       AND a.id=$8 AND a.fence=$9 AND a."finishedAt"=r."completedAt"
     JOIN public.messages m ON m.id=b.message_id AND m."runId"=r.id AND m."threadId"=t.thread_id
       AND m.role='user' AND m."authorUserId"=t.creator_id AND m."clientNonce"=t.client_nonce::text
     CROSS JOIN LATERAL torchling_governance.work_binding_scope(
       t.org,t.space_id,t.work_id,t.revision,t.bot_id,t.thread_id,t.group_id,$10) s
     WHERE b.org=$1 AND b.space_id=$2 AND b.creator_id=$3 AND b.run_id=$4 AND b.task_id=$5
       AND t.bot_id=$6 AND t.thread_id=$7 AND b.bound_at>=t.confirmed_at
       AND b.bound_at<t.confirmed_at+interval '5 minutes' AND clock_timestamp()<b.bound_at+interval '1 hour'
       AND NOT EXISTS (SELECT 1 FROM public.messages later WHERE later."threadId"=t.thread_id
         AND later.role='user' AND later.seq>m.seq AND later."createdAt"<=r."completedAt")
     FOR SHARE OF r,k,a,m`,
    [org, spaceId, userId, runId, taskId, botId, threadId, attemptId, leaseFence, GROUP_MEMBER_MIN],
  );
  if (!scope) return;
  const file = await publishedArtifact(tx, content, run, userId, scope.group_id);
  if (!file || workBindingOrg() !== org) return;
  const id = randomUUID();
  const summary = file.name.trim();
  const version = `v${file.version}`;
  const evidence = `SHA-256 ${file.hash}`;
  const key = content?.ring.encryptWrites ? await content.ring.current(spaceId) : undefined;
  const seal = (column: string, value: string) =>
    key
      ? encryptText(
          key,
          { table: "work_deliveries", column, rowId: id, owner: JSON.stringify([org, spaceId]) },
          value,
        )
      : ciphertextKeyId(value) || value.startsWith("\\")
        ? `\\${value}`
        : value;
  const manifest = digest(summary, version, evidence);
  const command = digest(
    org,
    spaceId,
    userId,
    scope.work_id,
    "boundRun",
    scope.revision,
    scope.request_id,
    runId,
    botId,
    file.id,
    manifest,
  );
  await tx.query("SELECT set_config('app.work_binding',$1,true)", [scope.request_id]);
  const saved = await tx.query(
    `INSERT INTO torchling_governance.work_deliveries
       (id,org,space_id,work_id,batch_no,previous_delivery_id,submitter_id,submitter_name,criteria_version,
        request_id,command_hash,manifest_hash,summary,version,evidence,submitter_is_bot,
        delegated_by_user_id,delegated_by_name,run_id,artifact_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,true,$16,$17,$18,$19)`,
    [
      id,
      org,
      spaceId,
      scope.work_id,
      scope.batch_no,
      scope.previous_id,
      botId,
      scope.bot_name,
      scope.criteria_version,
      scope.request_id,
      command,
      manifest,
      seal("summary", summary),
      seal("version", version),
      seal("evidence", evidence),
      userId,
      scope.creator_name,
      runId,
      file.id,
    ],
  );
  if (saved.rowCount !== 1) throw new Error("Work delivery conflict");
  const recorded = await tx.query(
    `WITH changed AS (
       UPDATE torchling_governance.work_orders SET state='pending_review',revision=revision+1,
         current_delivery_id=$1,updated_at=clock_timestamp()
       WHERE org=$2 AND space_id=$3 AND id=$4 AND revision=$5 AND creator_id=$6 AND lead_bot_id=$7
         AND state IN ('open','returned') AND criteria_version=$8 AND current_delivery_id IS NOT DISTINCT FROM $9
         AND reviewer_id=$10
       RETURNING org,space_id,id,revision,state,reviewer_id,reviewer_name
     )
     INSERT INTO torchling_governance.work_events
       (org,space_id,work_id,revision,request_id,command_hash,actor_id,actor_name,action,state,
        delivery_id,reviewer_id,reviewer_name,actor_is_bot)
     SELECT org,space_id,id,revision,$11,$12,$7,$13,'submit',state,$1,reviewer_id,reviewer_name,true FROM changed`,
    [
      id,
      org,
      spaceId,
      scope.work_id,
      scope.revision,
      userId,
      botId,
      scope.criteria_version,
      scope.previous_id,
      scope.reviewer_id,
      scope.request_id,
      command,
      scope.bot_name,
    ],
  );
  if (recorded.rowCount !== 1) throw new Error("Work revision conflict");
}

export function torchlingWorkCompletion(
  pool: Pool,
  prisma: PrismaClient,
): ExecutorDeps["onNativeRunCompleted"] {
  if (!workBindingOrg()) return undefined;
  return async (run) => {
    if (!botWorkDeliveryEnabled()) throw new WorkDeliveryDisabledError();
    const org = workBindingOrg();
    if (!org) throw new WorkDeliveryDisabledError();
    const tenant = currentDbContext();
    if (
      tenant?.kind !== "tenant" ||
      tenant.spaceId !== run.spaceId ||
      run.threadId.startsWith("tlt_")
    )
      return;
    const tx = await pool.connect();
    let discard = false;
    try {
      await tx.query("BEGIN");
      await tx.query("SET LOCAL lock_timeout='1s'");
      await tx.query("SET LOCAL statement_timeout='4s'");
      await deliver(tx, contentEncryptionOf(prisma), org, tenant.userId, run);
      await tx.query("COMMIT");
    } catch {
      try {
        await tx.query("ROLLBACK");
      } catch {
        discard = true;
      }
      throw new Error("Work delivery unavailable");
    } finally {
      tx.release(discard);
    }
  };
}
