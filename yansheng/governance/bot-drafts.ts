import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "../../packages/db/src/database/client.js";
import { checkProjectGrant } from "./project-grant.mjs";

// Only this isolated, local draft operation is implemented by this policy.
export const draftPolicy = "torchling-isolated-draft-v1";
export type DraftInput = {
  grantId: string;
  botId: string;
  userId: string;
  keyId: string;
  spaceId: string;
  project: string;
  task: string;
  body: string;
};
type Job = DraftInput & { traceId: string; revision?: string; epoch?: string };
type GrantRow = {
  grant_id: string;
  status: string;
  project_id: string;
  task_id: string;
  policy_version: string;
  valid_from: Date;
  expires_at: Date;
  operations: unknown;
  prohibitions: unknown;
  revision: string;
  revocation_epoch: string;
  source_epoch: string | null;
  roster_version: number | null;
  approved_by: string;
  actor_status: string;
  owner_status: string;
  kind: string;
  organization_id: string;
  principal_id: string;
  owner_id: string;
  platform: string;
  platform_account_id: string;
  bot_id: string;
  owner_account: string;
};

async function transaction<T>(pool: Pool, run: (tx: PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    await tx.query("SET LOCAL lock_timeout = '1s'");
    const result = await run(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    tx.release(discard);
  }
}

async function decision(
  tx: PoolClient,
  job: Job,
  operation = { resource: "project-draft", tool: "drafts", action: "append" },
) {
  await tx.query(
    "SELECT set_config('app.user_id',$1,true),set_config('app.space_id',$2,true),set_config('app.rls_bypass','off',true)",
    [job.userId, job.spaceId],
  );
  const {
    rows: [hold],
  } = await tx.query<{ reason: string | null }>(
    "SELECT torchling_governance.execution_hold($1,$2) AS reason",
    [job.project, job.botId],
  );
  const {
    rows: [g],
  } = await tx.query<GrantRow>(
    `
    SELECT g.*, p.status AS actor_status,p.kind,p.organization_id,p.owner_id,p.platform,
           p.platform_account_id,p.bot_id,o.status AS owner_status,o.platform_account_id AS owner_account
    FROM torchling_governance.project_grants g JOIN torchling_governance.principals p USING(principal_id)
    JOIN torchling_governance.principals o ON o.principal_id=p.owner_id
    WHERE g.grant_id=$1 AND p.platform='rakazo' AND o.platform='rakazo' AND o.kind='human'
      AND p.bot_id=$2 AND p.platform_account_id=$3 AND o.platform_account_id=$4
    FOR SHARE OF g,p,o`,
    [job.grantId, job.botId, job.keyId, job.userId],
  );
  if (!g) return { reason: "IDENTITY_OR_GRANT_MISMATCH", g };
  if (g.status === "revoked") return { reason: "GRANT_REVOKED", g };
  if (hold?.reason) return { reason: hold.reason, g };
  const {
    rows: [source],
  } = await tx.query<{ reason: string | null }>(
    "SELECT torchling_governance.project_guard($1,$2,$3) AS reason",
    [g.project_id, g.approved_by, g.source_epoch],
  );
  if (source?.reason) return { reason: source.reason, g };
  if (g.kind === "public_ai") {
    const checked = await tx.query(
      "SELECT torchling_governance.position_guard($1,$2,$3,$4::jsonb) AS allowed",
      [g.principal_id, g.roster_version, job.task, JSON.stringify(operation)],
    );
    if (!checked.rows[0]?.allowed) return { reason: "PUBLIC_POSITION_SCOPE_DENIED", g };
  }
  if (g.owner_status !== "active") return { reason: "OWNER_INACTIVE", g };
  const {
    rows: [binding],
  } = await tx.query<{ expiresAt: Date | null }>(
    `
    SELECT k."expiresAt" FROM public.api_keys k JOIN public."user" u ON u.id=k."referenceId"
    JOIN public.space_members m ON m."userId"=u.id JOIN public.spaces s ON s.id=m."spaceId"
    JOIN torchling_governance.rakazo_organization_binding org ON org.platform_organization_id=s."organizationId"
      AND org.organization_id='yansheng'
    JOIN public.member membership ON membership."organizationId"=s."organizationId" AND membership."userId"=u.id
    JOIN public.bots b ON b."spaceId"=s.id
    WHERE k.id=$1 AND k."referenceId"=$2 AND b.id=$3 AND s.id=$4 AND b."userId"=u.id
      AND k.enabled IS NOT FALSE AND u."deactivatedAt" IS NULL AND b."archivedAt" IS NULL
      AND s."pausedAt" IS NULL AND s."deletingAt" IS NULL FOR SHARE OF k,u,m,s,b,org,membership`,
    [job.keyId, job.userId, job.botId, job.spaceId],
  );
  if (!binding) return { reason: "PLATFORM_ACCESS_INACTIVE", g };
  const {
    rows: [clock],
  } = await tx.query<{ now: Date }>("SELECT clock_timestamp() AS now");
  const now = clock!.now.getTime();
  if (binding.expiresAt && binding.expiresAt.getTime() <= now)
    return { reason: "PLATFORM_KEY_EXPIRED", g };
  if (
    job.revision !== undefined &&
    (job.revision !== g.revision || job.epoch !== g.revocation_epoch)
  )
    return { reason: "GRANT_VERSION_CHANGED", g };
  const actor = {
    principal: g.principal_id,
    owner: g.owner_id,
    platform: g.platform,
    account: g.platform_account_id,
    bot: g.bot_id,
    organization: g.organization_id,
    type: g.kind,
    status: g.actor_status,
  };
  const reason = checkProjectGrant({
    actor,
    policyVersion: draftPolicy,
    now,
    request: {
      grantId: job.grantId,
      project: job.project,
      task: job.task,
      ...operation,
    },
    grant: {
      ...actor,
      id: g.grant_id,
      status: g.status,
      project: g.project_id,
      task: g.task_id,
      policyVersion: g.policy_version,
      validFrom: g.valid_from.getTime(),
      expiresAt: g.expires_at.getTime(),
      operations: g.operations,
      prohibitions: g.prohibitions,
    },
  });
  return { reason, g };
}

async function audit(
  tx: PoolClient,
  job: Job,
  phase: "enqueue" | "write",
  reason: string,
  g?: GrantRow,
) {
  await tx.query(
    `INSERT INTO torchling_governance.bot_draft_audit
    (trace_id,phase,grant_id,bot_id,reason,revision,epoch,policy_version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      job.traceId,
      phase,
      job.grantId,
      job.botId,
      reason,
      g?.revision ?? null,
      g?.revocation_epoch ?? null,
      draftPolicy,
    ],
  );
}

export async function prepareChatDispatch(pool: Pool, input: DraftInput) {
  return transaction(pool, async (tx) => {
    const traceId = randomUUID();
    const job = { ...input, traceId };
    const { reason, g } = await decision(tx, job);
    if (reason !== "SCOPE_MATCH" || !g) {
      await audit(tx, job, "enqueue", reason, g);
      return { allowed: false, traceId };
    }
    await tx.query(
      `INSERT INTO torchling_governance.chat_dispatch
      (id,grant_id,revision,epoch,user_id,bot_id,space_id,prompt_digest,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,LEAST($9::timestamptz,clock_timestamp()+interval '2 minutes'))`,
      [
        traceId,
        input.grantId,
        g.revision,
        g.revocation_epoch,
        input.userId,
        input.botId,
        input.spaceId,
        createHash("sha256").update(input.body).digest("hex"),
        g.expires_at,
      ],
    );
    await audit(tx, job, "enqueue", "DISPATCH_PREPARED", g);
    return { allowed: true, traceId, clientNonce: "torchling-draft:" + traceId };
  });
}

// Native API and MCP share a read path. An append grant alone cannot read the task transcript.
export function nativeTaskAccess(pool: Pool) {
  return async (
    taskId: string,
    userId: string,
    spaceId: string,
    keyId: string | null,
    operation: "read" | "reply",
  ) =>
    transaction(pool, async (tx) => {
      const {
        rows: [bound],
      } = await tx.query(
        `SELECT d.grant_id,d.space_id,d.bot_id,d.user_id,d.revision,d.epoch,g.project_id,g.task_id
        FROM torchling_governance.chat_task_grants b
        JOIN torchling_governance.project_grants g USING(grant_id)
        LEFT JOIN torchling_governance.chat_dispatch d ON d.native_task_id=b.native_task_id
        WHERE b.native_task_id=$1`,
        [taskId],
      );
      if (!bound) return { allowed: true };
      const traceId = randomUUID();
      // Bindings from before the dispatch migration lack a verified caller binding.
      let reason = "PLATFORM_ACCESS_INACTIVE";
      if (keyId && bound.user_id === userId && bound.space_id === spaceId) {
        const checked = await decision(
          tx,
          {
            traceId,
            grantId: bound.grant_id,
            botId: bound.bot_id,
            userId,
            keyId,
            spaceId,
            project: bound.project_id,
            task: bound.task_id,
            body: "",
            revision: bound.revision,
            epoch: bound.epoch,
          },
          { resource: "task-transcript", tool: "tasks", action: "read" },
        );
        reason = checked.reason;
        if (reason === "SCOPE_MATCH" && operation === "reply") reason = "NEW_DISPATCH_REQUIRED";
      }
      await tx.query(
        `INSERT INTO torchling_governance.task_access_events(trace_id,native_task_id,grant_id,user_id,operation,reason)
        VALUES ($1,$2,(SELECT grant_id FROM torchling_governance.chat_task_grants WHERE native_task_id=$2),$3,$4,$5)`,
        [traceId, taskId, userId, operation, reason],
      );
      return { allowed: reason === "SCOPE_MATCH", traceId };
    });
}

export function accessDraftDownload(
  pool: Pool,
  caller: { userId: string; keyId: string },
  ref: string,
  mode: "issue" | "read",
) {
  return transaction(pool, async (tx) => {
    const traceId = randomUUID();
    let draftId = mode === "issue" ? ref : null;
    if (mode === "read") {
      const tokenHash = createHash("sha256").update(ref).digest("hex");
      const found = await tx.query(
        "SELECT draft_id FROM torchling_governance.draft_downloads WHERE token_digest=$1 AND expires_at>clock_timestamp()",
        [tokenHash],
      );
      draftId = found.rows[0]?.draft_id ?? null;
    }
    const {
      rows: [job],
    } = await tx.query<Job>(
      `SELECT j.grant_id AS "grantId",j.bot_id AS "botId",j.key_id AS "keyId",j.user_id AS "userId",j.space_id AS "spaceId",j.project_id AS project,j.task_id AS task,j.revision,j.epoch
      FROM torchling_governance.project_drafts d JOIN torchling_governance.bot_draft_jobs j USING(trace_id)
      WHERE d.trace_id=$1 AND j.user_id=$2 AND j.key_id=$3`,
      [draftId, caller.userId, caller.keyId],
    );
    const check = job
      ? await decision(
          tx,
          { ...job, body: "", traceId },
          { resource: "project-draft", tool: "drafts", action: "download" },
        )
      : null;
    const reason = check?.reason ?? "DOWNLOAD_UNAVAILABLE";
    await tx.query(
      "INSERT INTO torchling_governance.download_audit(trace_id,user_id,operation,reason,draft_id) VALUES($1,$2,$3,$4,$5)",
      [traceId, caller.userId, mode, reason, draftId],
    );
    if (reason !== "SCOPE_MATCH") return { allowed: false, traceId } as const;
    if (mode === "read") {
      const {
        rows: [draft],
      } = await tx.query<{ body: string }>(
        "SELECT body FROM torchling_governance.project_drafts WHERE trace_id=$1",
        [draftId],
      );
      return { allowed: true, traceId, body: draft!.body } as const;
    }
    const token = randomUUID();
    await tx.query(
      "INSERT INTO torchling_governance.draft_downloads VALUES($1,$2,least($3,clock_timestamp()+interval '2 minutes'))",
      [createHash("sha256").update(token).digest("hex"), draftId, check!.g!.expires_at],
    );
    return { allowed: true, traceId, token } as const;
  });
}

export function enqueueDraft(pool: Pool, input: DraftInput) {
  return transaction(pool, (tx) => queueChecked(tx, { ...input, traceId: randomUUID() }));
}

async function queueChecked(tx: PoolClient, job: Job) {
  const { reason, g } = await decision(tx, job);
  const queued = reason === "SCOPE_MATCH" && !!g;
  if (queued)
    await tx.query(
      `INSERT INTO torchling_governance.bot_draft_jobs
      (trace_id,grant_id,bot_id,user_id,key_id,space_id,project_id,task_id,revision,epoch,body)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        job.traceId,
        job.grantId,
        job.botId,
        job.userId,
        job.keyId,
        job.spaceId,
        job.project,
        job.task,
        g.revision,
        g.revocation_epoch,
        job.body,
      ],
    );
  await audit(tx, job, "enqueue", queued ? "QUEUED" : reason, g);
  return { queued, traceId: job.traceId };
}

export type ChatInvocation = {
  runId: string;
  taskId: string;
  botId: string;
  spaceId: string;
  userId: string;
  leaseOwner: string;
  fence: number;
  executionId: string;
  tool: string;
  body?: string;
  replayOnly?: boolean;
};
export function chatDraftService(pool: Pool) {
  return async (call: ChatInvocation) =>
    transaction(pool, async (tx) => {
      const traceId = randomUUID();
      const digest =
        typeof call.body === "string" ? createHash("sha256").update(call.body).digest("hex") : null;
      const event = async (reason: string, grantId: string | null = null, trace = traceId) => {
        await tx.query(
          `INSERT INTO torchling_governance.chat_tool_events
        (trace_id,run_id,execution_id,bot_id,native_task_id,tool,reason,grant_id,request_digest)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [
            trace,
            call.runId,
            call.executionId,
            call.botId,
            call.taskId,
            call.tool,
            reason,
            grantId,
            digest,
          ],
        );
        return reason === "QUEUED" || reason === "ALREADY_QUEUED"
          ? { queued: true, traceId: trace }
          : { error: reason, traceId: trace };
      };
      if (call.tool !== "project_draft_append") return event("TOOL_OUT_OF_SCOPE");
      if (
        typeof call.body !== "string" ||
        !call.body.trim() ||
        call.body.length > 8192 ||
        call.body.includes("\u0000")
      )
        return event("INVALID_DRAFT");
      await tx.query(
        "SELECT set_config('app.user_id',$1,true),set_config('app.space_id',$2,true),set_config('app.rls_bypass','off',true)",
        [call.userId, call.spaceId],
      );
      const {
        rows: [run],
      } = await tx.query(
        `SELECT r.id FROM public.runs r JOIN public.tasks t ON t.id=r."taskId"
      JOIN public.threads h ON h.id=t."threadId" AND h.id=r."threadId"
      WHERE r.id=$1 AND t.id=$2 AND r."spaceId"=$3 AND t."spaceId"=$3 AND h."spaceId"=$3
      AND r."userId"=$4 AND t."userId"=$4 AND r."botId"=$5 AND t."botId"=$5 AND h."botId"=$5
      AND r."leaseOwner"=$6 AND r."leaseFence"=$7 AND r."leaseExpiresAt">clock_timestamp()
      FOR UPDATE OF r FOR SHARE OF t,h`,
        [
          call.runId,
          call.taskId,
          call.spaceId,
          call.userId,
          call.botId,
          call.leaseOwner,
          call.fence,
        ],
      );
      if (!run) return event("RUN_NOT_AUTHORIZED");
      const {
        rows: [bound],
      } = await tx.query(
        `SELECT g.grant_id,g.project_id,g.task_id,p.platform_account_id,b.revision,b.epoch
      FROM torchling_governance.chat_task_grants b JOIN torchling_governance.project_grants g USING(grant_id)
      JOIN torchling_governance.principals p USING(principal_id) WHERE b.native_task_id=$1 AND p.bot_id=$2 FOR SHARE OF b,g,p`,
        [call.taskId, call.botId],
      );
      if (!bound) return event("TASK_NOT_BOUND");
      const job = {
        traceId,
        grantId: bound.grant_id,
        revision: bound.revision,
        epoch: bound.epoch,
        userId: call.userId,
        keyId: bound.platform_account_id,
        spaceId: call.spaceId,
        botId: call.botId,
        project: bound.project_id,
        task: bound.task_id,
        body: call.body,
      };
      const {
        rows: [prior],
      } = await tx.query(
        "SELECT trace_id,request_digest FROM torchling_governance.chat_tool_events WHERE run_id=$1 AND execution_id=$2 AND reason='QUEUED'",
        [call.runId, call.executionId],
      );
      if (prior) {
        const { reason } = await decision(tx, job);
        if (reason !== "SCOPE_MATCH") return event(reason, job.grantId);
        if (prior.request_digest !== digest) return event("REPLAY_INPUT_MISMATCH", job.grantId);
        return event("ALREADY_QUEUED", job.grantId, prior.trace_id);
      }
      if (call.replayOnly) return event("REPLAY_NO_RECEIPT", job.grantId);
      const result = await queueChecked(tx, job);
      if (result.queued) return event("QUEUED", job.grantId);
      const {
        rows: [denied],
      } = await tx.query(
        "SELECT reason FROM torchling_governance.bot_draft_audit WHERE trace_id=$1 AND phase='enqueue'",
        [traceId],
      );
      return event(denied.reason, job.grantId);
    });
}

// Persist the attempt reservation independently of the business transaction. A
// failed or interrupted write rolls back completely, without resetting its retry budget.
export async function consumeDraft(pool: Pool) {
  const claim = await transaction(pool, async (tx) => {
    const {
      rows: [row],
    } = await tx.query<{
      traceId: string;
      attempt: number;
      expired: boolean;
      claimId: string;
    }>(`WITH candidate AS (
      SELECT trace_id,attempts FROM torchling_governance.bot_draft_jobs
      WHERE state='queued' AND available_at<=clock_timestamp()
      ORDER BY queued_at,trace_id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE torchling_governance.bot_draft_jobs j SET attempts=least(3,j.attempts+1),
      claim_id=gen_random_uuid(),available_at=clock_timestamp()+interval '30 seconds' FROM candidate c WHERE j.trace_id=c.trace_id
      RETURNING j.trace_id AS "traceId",j.claim_id AS "claimId",j.attempts AS attempt,c.attempts=3 AS expired`);
    return row;
  });
  if (!claim) return null;
  const { traceId, attempt, expired, claimId } = claim;
  async function lockedJob(tx: PoolClient) {
    const {
      rows: [job],
    } = await tx.query<Job>(
      `SELECT trace_id AS "traceId",grant_id AS "grantId",bot_id AS "botId",
      user_id AS "userId",key_id AS "keyId",space_id AS "spaceId",project_id AS project,task_id AS task,revision,epoch,body
      FROM torchling_governance.bot_draft_jobs WHERE trace_id=$1 AND attempts=$2 AND claim_id=$3 AND state='queued' FOR UPDATE`,
      [traceId, attempt, claimId],
    );
    return job;
  }
  async function finish(tx: PoolClient, job: Job, reason: string, g?: GrantRow) {
    await audit(tx, job, "write", reason, g);
    await tx.query(
      "UPDATE torchling_governance.bot_draft_jobs SET state=$2,body=NULL WHERE trace_id=$1",
      [traceId, reason === "WRITTEN" ? "written" : "denied"],
    );
    return { traceId, reason };
  }
  try {
    return await transaction(pool, async (tx) => {
      const job = await lockedJob(tx);
      if (!job) return null;
      if (expired) return finish(tx, job, "WRITE_RETRY_EXHAUSTED");
      const { reason, g } = await decision(tx, job);
      if (reason !== "SCOPE_MATCH") return finish(tx, job, reason, g);
      await tx.query(
        "INSERT INTO torchling_governance.project_drafts(trace_id,project_id,task_id,body) VALUES($1,$2,$3,$4)",
        [traceId, job.project, job.task, job.body],
      );
      return finish(tx, job, "WRITTEN", g);
    });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? error.code : null;
    if (code !== "55P03" && code !== "40P01") throw error;
    return transaction(pool, async (tx) => {
      const job = await lockedJob(tx);
      if (!job) return null;
      const reason = code === "40P01" ? "DEADLOCK" : "LOCK_TIMEOUT";
      await tx.query(
        "INSERT INTO torchling_governance.draft_attempt_events(trace_id,attempt,reason) VALUES($1,$2,$3)",
        [traceId, attempt, reason],
      );
      if (attempt === 3) return finish(tx, job, "WRITE_RETRY_EXHAUSTED");
      await tx.query(
        "UPDATE torchling_governance.bot_draft_jobs SET available_at=clock_timestamp()+$2 * interval '250 milliseconds' WHERE trace_id=$1",
        [traceId, attempt],
      );
      return { traceId, reason };
    });
  }
}
