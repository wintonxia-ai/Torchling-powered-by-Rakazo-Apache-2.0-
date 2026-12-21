import assert from "node:assert/strict";
import { check, session } from "./local.mjs";
import {
  bindProjectDispatch,
  chatDraftService,
  consumeDraft,
  enqueueDraft,
  prepareChatDispatch,
  runAsTenant,
} from "./runtime.test-support.mjs";

export async function production(db, { prisma, pool }, actor) {
  const tenant = (fn) => runAsTenant(actor, fn);
  const {
    rows: [grant],
  } = await pool.query(
    "SELECT grant_id FROM torchling_governance.project_grants WHERE project_id='acl-draft-project'",
  );
  check(grant?.grant_id, "isolated grant");
  const input = {
    grantId: grant.grant_id,
    userId: actor.userId,
    spaceId: actor.spaceId,
    botId: actor.botId,
    keyId: "acl-synthetic-ref",
    project: "acl-draft-project",
    task: "fixture",
    body: "dispatch-fixture",
  };
  for (const statement of [
    "INSERT INTO torchling_governance.chat_task_grants VALUES ('acl-forged',gen_random_uuid(),1,0)",
    "UPDATE torchling_governance.chat_dispatch SET native_task_id='acl-other' WHERE false",
    "SELECT torchling_governance.pi_live_xid('1', '1'::xid)",
    "SELECT torchling_governance.pi_append_allowed(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)",
    "INSERT INTO torchling_governance.bot_draft_jobs(trace_id,grant_id,bot_id,user_id,key_id,space_id,project_id,task_id,revision,epoch,body) SELECT gen_random_uuid(),grant_id,bot_id,user_id,key_id,space_id,project_id,'unexpected',revision,epoch,'fixture' FROM torchling_governance.bot_draft_jobs WHERE bot_id='acl-bot' LIMIT 1",
  ])
    await assert.rejects(() => tenant(() => pool.query(statement)), { code: "42501" });
  check(
    !(await tenant(() => prepareChatDispatch(pool, { ...input, task: "outside" }))).allowed,
    "dispatch denial",
  );
  const receipt = await tenant(() => prepareChatDispatch(pool, input));
  check(receipt.allowed, "prepare");
  const nonce = receipt.clientNonce;
  const bind = (text, who = actor, insert = true) =>
    tenant(() =>
      prisma.$transaction(async (tx) => {
        if (insert) {
          await tx.$executeRaw`INSERT INTO public.messages(id,"threadId",seq,role,blocks,"authorUserId","clientNonce")
     VALUES ('acl-dispatch-message','acl-thread',4,'user','[]',${actor.userId},${nonce})`;
          await tx.$executeRaw`INSERT INTO public.tasks(id,"spaceId","userId","botId","threadId",prompt,status,"updatedAt")
     VALUES ('acl-dispatch-task',${actor.spaceId},${actor.userId},${actor.botId},'acl-thread','fixture','queued',now())`;
        }
        await bindProjectDispatch(tx, nonce, who, actor.botId, text, "acl-dispatch-task");
        await tx.$executeRaw`INSERT INTO public.runs(id,"spaceId","userId","botId","threadId","taskId",status,trigger,"updatedAt",
    "sourceMessageId","leaseOwner","leaseFence","leaseExpiresAt")
    VALUES ('acl-dispatch-run',${actor.spaceId},${actor.userId},${actor.botId},'acl-thread','acl-dispatch-task','running','user',now(),
     'acl-dispatch-message','acl-consumer',7,now()+interval '2 minutes')`;
        await tx.$executeRaw`UPDATE public.messages SET "runId"='acl-dispatch-run' WHERE id='acl-dispatch-message'`;
        await tx.$executeRaw`INSERT INTO public.attempts(id,"runId",fence,status) VALUES('acl-dispatch-attempt','acl-dispatch-run',7,'running')`;
      }),
    );
  for (const run of [
    () => bind("changed"),
    () => bind(input.body, { ...actor, userId: "other" }),
    () => bind(input.body, actor, false),
  ])
    await assert.rejects(run, { code: "FORBIDDEN" });
  await bind(input.body);
  await assert.rejects(() => bind(input.body, actor, false), { code: "FORBIDDEN" });
  check(
    (
      await pool.query(
        "SELECT FROM torchling_governance.chat_task_grants WHERE native_task_id='acl-dispatch-task'",
      )
    ).rowCount === 1,
    "one task binding",
  );
  const invoke = chatDraftService(pool);
  const call = {
    runId: "acl-dispatch-run",
    taskId: "acl-dispatch-task",
    botId: actor.botId,
    userId: actor.userId,
    spaceId: actor.spaceId,
    leaseOwner: "acl-consumer",
    fence: 7,
    executionId: "acl-execution",
    tool: "project_draft_append",
    body: "draft-fixture",
  };
  check(
    (await tenant(() => invoke({ ...call, fence: 8 }))).error === "RUN_NOT_AUTHORIZED",
    "wrong lease",
  );
  const queued = await tenant(() => invoke(call));
  check(queued.queued, "authorized invocation");
  const replay = await tenant(() => invoke({ ...call, replayOnly: true }));
  check(replay.queued && replay.traceId === queued.traceId, "replayed receipt");
  check(
    (await tenant(() => invoke({ ...call, body: "different" }))).error === "REPLAY_INPUT_MISMATCH",
    "replay mismatch",
  );
  console.log(
    "dispatch prepare, atomic binding, foreign actor, digest, receipt and lease checks OK",
  );
  await session(db, false, async (owner) => {
    await owner.query("BEGIN");
    try {
      await owner.query(
        "SELECT FROM torchling_governance.project_grants WHERE project_id='acl-draft-project' FOR UPDATE",
      );
      const retry = await consumeDraft(pool);
      check(
        retry?.reason === "LOCK_TIMEOUT" && retry.traceId === queued.traceId,
        "locked grant retry",
      );
      check(
        (
          await owner.query("SELECT FROM torchling_governance.project_drafts WHERE trace_id=$1", [
            queued.traceId,
          ])
        ).rowCount === 0,
        "no partial write",
      );
    } finally {
      await owner.query("ROLLBACK");
    }
    // Recreate the retry deadline in this isolated fixture without a timer loop.
    await owner.query(
      "UPDATE torchling_governance.bot_draft_jobs SET available_at=clock_timestamp() WHERE trace_id=$1 AND state='queued' AND attempts=1",
      [queued.traceId],
    );
    const written = await consumeDraft(pool);
    check(written?.reason === "WRITTEN" && written.traceId === queued.traceId, "retry completed");
    check(
      (
        await owner.query(
          `SELECT FROM torchling_governance.bot_draft_jobs j
   JOIN torchling_governance.draft_attempt_events e USING(trace_id)
   JOIN torchling_governance.project_drafts d USING(trace_id)
   WHERE j.trace_id=$1 AND j.state='written' AND j.attempts=2 AND j.body IS NULL
    AND e.reason='LOCK_TIMEOUT' AND e.attempt=1 AND d.body='draft-fixture'`,
          [queued.traceId],
        )
      ).rowCount === 1,
      "one retried draft",
    );
  });
  const direct = await tenant(() => enqueueDraft(pool, input));
  check(direct.queued && (await consumeDraft(pool))?.traceId === direct.traceId, "direct draft");
  check((await consumeDraft(pool)) === null, "no duplicate");
  console.log(
    "draft production to consumption, lock timeout, attempt 2 written once, direct queue OK",
  );
}
