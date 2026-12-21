import { randomUUID } from "node:crypto";
import type { z } from "zod";
import type {
  Wave5Attempt,
  Wave5AttemptEvent,
  wave5Recover,
  wave5Reply,
} from "../../../../../packages/contracts/src/torchling-wave5-trace-cross.js";
import { wave5ExecutionSource } from "../../../../../packages/contracts/src/torchling-wave5-trace-cross.js";
import type { Context } from "../../routes/torchling-work/model.js";
import { check, hash } from "../../routes/torchling-work/model.js";
import { loadOrder } from "../../routes/torchling-work/storage.js";
import { WaveError } from "./group-intake-bridge.js";
import { gate } from "./serial-allocator.js";

async function parent(ctx: Context, workId: string) {
  const order = await loadOrder(ctx, workId, true);
  check(order.creator_id === ctx.userId, 403);
  await ctx.tx.query(
    "SELECT work_id FROM torchling_governance.a_w5_work_schedules WHERE work_id=$1 FOR UPDATE",
    [workId],
  );
  return order;
}
async function attempt(ctx: Context, workId: string, id: string, lock: boolean) {
  const {
    rows: [a],
  } = await ctx.tx.query(
    `SELECT * FROM torchling_governance.a_w5_work_attempts WHERE org=$1 AND space_id=$2 AND work_id=$3 AND id=$4${lock ? " FOR UPDATE" : ""}`,
    [ctx.org, ctx.spaceId, workId, id],
  );
  check(a, 404);
  return a;
}
export async function beginAttempt(ctx: Context, workId: string, x: Wave5Attempt) {
  const { org, spaceId, tx } = ctx,
    work = await parent(ctx, workId);
  const {
    rows: [prev],
  } = await tx.query(
    "SELECT * FROM torchling_governance.a_w5_work_attempts WHERE work_id=$1 AND is_current FOR UPDATE",
    [workId],
  );
  if (prev?.id === x.attemptId) {
    check(
      prev.dispatch_id === x.dispatchId &&
        prev.run_id === x.runId &&
        wave5ExecutionSource.parse(prev.exec_path) === x.execPath &&
        prev.binding_id === x.bindingId &&
        prev.binding_version === x.bindingVersion,
    );
    return { ok: true, attemptId: prev.id, attemptNo: prev.attempt_no, replayed: true };
  }
  check(
    work.revision === x.expectedRevision && (work.state === "open" || work.state === "returned"),
  );
  check(
    (x.bindingId === null) === (x.bindingVersion === null) &&
      (!x.execPath.includes("local") || x.bindingId),
    403,
  );
  if (prev) {
    check(["failed", "stopped", "submitted"].includes(prev.exec_state));
    check(
      (
        await tx.query(
          "UPDATE torchling_governance.a_w5_work_attempts SET is_current=false,ended_at=coalesce(ended_at,now()),updated_at=now() WHERE id=$1 AND is_current",
          [prev.id],
        )
      ).rowCount === 1,
    );
  }
  const n = (prev?.attempt_no ?? 0) + 1;
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_work_attempts(id,org,space_id,work_id,attempt_no,dispatch_id,run_id,exec_path,binding_id,binding_version,exec_state)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'queued')`,
    [
      x.attemptId,
      org,
      spaceId,
      workId,
      n,
      x.dispatchId,
      x.runId,
      x.execPath,
      x.bindingId,
      x.bindingVersion,
    ],
  );
  return { ok: true, attemptId: x.attemptId, attemptNo: n, replayed: false };
}
export async function appendEvent(
  ctx: Context,
  workId: string,
  id: string,
  event: Wave5AttemptEvent,
) {
  const { org, spaceId, tx } = ctx;
  const work = await parent(ctx, workId),
    a = await attempt(ctx, workId, id, true);
  const digest = hash(event);
  const { rows: prior } = await tx.query(
    "SELECT seq,event_id,payload_digest FROM torchling_governance.a_w5_work_attempt_events WHERE attempt_id=$1 AND (event_id=$2 OR seq=$3)",
    [id, event.eventId, event.seq],
  );
  if (prior.length === 1 && prior[0]?.payload_digest === digest)
    return { ok: true, replayed: true };
  const {
    rows: [last],
  } = await tx.query(
    "SELECT coalesce(max(seq),0)+1 n FROM torchling_governance.a_w5_work_attempt_events WHERE attempt_id=$1",
    [id],
  );
  const conflict = prior.length > 0 || last?.n !== event.seq;
  const stale =
    !a.is_current ||
    work.state === "approved" ||
    ["failed", "stopped", "submitted"].includes(a.exec_state);
  const kind = conflict
    ? "seq_payload_conflict"
    : stale
      ? "late_stale_event"
      : (event.exception ??
        (event.execState === "failed"
          ? "runtime_failed"
          : event.execState === "disconnected_reconciling"
            ? "host_disconnected"
            : null));
  const next = event.execState ?? a.exec_state;
  if (!conflict && !stale) {
    check(next !== "submitted" || work.state === "pending_review");
    check(next !== "queued" || a.exec_state === "queued");
    check(next !== "waiting_input" || event.waitingForUserId === work.creator_id, 403);
    check(
      (
        await tx.query(
          `UPDATE torchling_governance.a_w5_work_attempts SET exec_state=$2,waiting_for_user_id=$3,waiting_question_id=$4,
 cost_status=CASE WHEN $5::text IS NULL THEN cost_status ELSE 'known' END,cost_micros=coalesce($5,cost_micros),updated_at=now(),
 ended_at=CASE WHEN $2 IN ('failed','stopped','submitted') THEN now() END WHERE id=$1 AND is_current`,
          [
            id,
            next,
            next === "waiting_input" ? event.waitingForUserId : null,
            next === "waiting_input" ? event.waitingQuestionId : null,
            event.costMicros,
          ],
        )
      ).rowCount === 1,
    );
  }
  await gate(ctx, JSON.stringify([org, spaceId, workId]));
  if (!conflict)
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_work_attempt_events(id,org,space_id,work_id,attempt_id,seq,event_id,payload_digest,event_kind,node_key,input_summary,tool_name,duration_ms,cost_status,artifact_ref,artifact_version,is_late_or_stale)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        randomUUID(),
        org,
        spaceId,
        workId,
        id,
        event.seq,
        event.eventId,
        digest,
        event.eventKind,
        event.nodeKey,
        event.inputSummary,
        event.toolName,
        event.durationMs,
        event.costMicros === undefined ? "unknown" : "known",
        event.artifactRef,
        event.artifactVersion,
        stale,
      ],
    );
  if (kind)
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_work_execution_exceptions(id,org,space_id,work_id,attempt_id,event_id,kind,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8)
 ON CONFLICT (org,work_id,attempt_id,event_id) DO NOTHING`,
      [randomUUID(), org, spaceId, workId, id, event.eventId, kind, event.reason ?? kind],
    );
  return { ok: !conflict, exception: kind, isLateOrStale: stale, replayed: false };
}
export async function listAttempts(ctx: Context, workId: string, resume = false) {
  const { rows } = await ctx.tx.query(
    `SELECT a.id "attemptId",a.attempt_no "attemptNo",a.is_current "isCurrent",a.exec_path "execPath",a.exec_state "execState",a.cost_status "costStatus",a.cost_micros "costMicros",e.task_no "taskNo",
 (a.is_current AND w.creator_id=$4 AND w.state<>'approved' AND a.exec_state IN ('failed','disconnected_reconciling') AND EXISTS(SELECT FROM torchling_governance.a_w5_work_execution_exceptions ex WHERE ex.attempt_id=a.id AND NOT EXISTS(SELECT FROM torchling_governance.a_w5_work_exception_resolutions rr WHERE rr.exception_id=ex.id))) recoverable
 FROM torchling_governance.a_w5_work_attempts a JOIN torchling_governance.work_orders w ON w.id=a.work_id JOIN torchling_governance.a_w5_work_extensions e ON e.work_id=w.id WHERE a.org=$1 AND a.space_id=$2 AND a.work_id=$3 ORDER BY a.attempt_no DESC`,
    [ctx.org, ctx.spaceId, workId, ctx.userId],
  );
  const attempts = rows.map(({ recoverable, ...a }) => ({
    ...a,
    execPath: wave5ExecutionSource.parse(a.execPath),
    canRecover: resume && recoverable,
  }));
  return {
    ok: true,
    workId,
    taskNo: rows[0]?.taskNo,
    attempts,
    canRecover: attempts.some((a) => a.canRecover),
  };
}
export async function trace(ctx: Context, workId: string, id: string, resume = true) {
  const a = await attempt(ctx, workId, id, false);
  const { tx } = ctx;
  const { rows: events } = await tx.query(
    `SELECT event_id "eventId",seq,event_kind "eventKind",node_key "nodeKey",input_summary "inputSummary",tool_name "toolName",duration_ms "durationMs",cost_status "costStatus",artifact_ref "artifactRef",artifact_version "artifactVersion",is_late_or_stale "isLateOrStale",occurred_at "occurredAt" FROM torchling_governance.a_w5_work_attempt_events WHERE attempt_id=$1 ORDER BY seq`,
    [id],
  );
  const { rows: exceptions } = await tx.query(
    `SELECT id,id "exceptionId",kind,reason,event_id "eventId",occurred_at "occurredAt" FROM torchling_governance.a_w5_work_execution_exceptions WHERE attempt_id=$1 ORDER BY occurred_at,id`,
    [id],
  );
  const { rows: resolutions } = await tx.query(
    `SELECT exception_id "exceptionId",resolution_note "resolutionNote",resolved_by "resolvedBy",resolved_at "resolvedAt" FROM torchling_governance.a_w5_work_exception_resolutions WHERE attempt_id=$1 ORDER BY resolved_at,id`,
    [id],
  );
  const {
    rows: [ext],
  } = await tx.query(
    "SELECT e.task_no,w.creator_id,w.state FROM torchling_governance.a_w5_work_extensions e JOIN torchling_governance.work_orders w ON w.id=e.work_id WHERE e.work_id=$1",
    [workId],
  );
  return {
    ok: true,
    workId,
    taskNo: ext?.task_no,
    attemptId: id,
    attemptNo: a.attempt_no,
    runId: a.run_id,
    isCurrent: a.is_current,
    execState: a.exec_state,
    waitingForUserId: a.waiting_for_user_id,
    waitingQuestionId: a.waiting_question_id,
    bindingVersion: a.binding_version,
    execPath: wave5ExecutionSource.parse(a.exec_path),
    canRecover:
      resume &&
      a.is_current &&
      ext?.creator_id === ctx.userId &&
      ext.state !== "approved" &&
      ["failed", "disconnected_reconciling"].includes(a.exec_state) &&
      exceptions.some((e) => !resolutions.some((r) => r.exceptionId === e.id)),
    canReply:
      resume &&
      a.is_current &&
      ext?.creator_id === ctx.userId &&
      ext.state !== "approved" &&
      a.exec_state === "waiting_input" &&
      a.waiting_for_user_id === ctx.userId,
    costStatus: a.cost_status,
    costMicros: a.cost_micros,
    events,
    exceptions,
    resolutions,
  };
}
type Recovery = z.infer<typeof wave5Reply> | z.infer<typeof wave5Recover>;
export async function recoverAttempt(
  ctx: Context,
  workId: string,
  id: string,
  x: Recovery,
  send: (ctx: Context, work: string, run: string, x: Recovery) => Promise<boolean>,
) {
  const work = await parent(ctx, workId),
    a = await attempt(ctx, workId, id, true);
  if (!a.is_current || x.expectedAttemptId !== id || work.state === "approved")
    throw new WaveError(
      409,
      "STALE_ATTEMPT_RECOVERY_FORBIDDEN",
      "旧执行轮次已失去当前写权，请核对当前轮次状态。",
    );
  const { org, spaceId, userId, tx } = ctx;
  const replay = await tx.query(
    "SELECT id FROM torchling_governance.a_w5_work_attempt_events WHERE attempt_id=$1 AND event_id=$2",
    [id, x.requestId],
  );
  if (replay.rowCount) return { ok: true, replayed: true };
  if ("questionId" in x) {
    check(
      a.exec_state === "waiting_input" &&
        a.waiting_question_id === x.questionId &&
        a.waiting_for_user_id === userId,
      403,
    );
  } else {
    check(
      a.run_id === x.expectedRunId &&
        a.binding_version === x.expectedBindingVersion &&
        wave5ExecutionSource.parse(a.exec_path) === x.expectedExecPath,
    );
    check(a.exec_state === "disconnected_reconciling" || a.exec_state === "failed");
    check(
      (
        await tx.query(
          `SELECT 1 FROM torchling_governance.a_w5_work_execution_exceptions e WHERE e.attempt_id=$1 AND e.id=$2 AND NOT EXISTS(SELECT FROM torchling_governance.a_w5_work_exception_resolutions WHERE exception_id=e.id)`,
          [id, x.exceptionId],
        )
      ).rowCount === 1,
    );
  }
  // The runtime must reconcile the existing run, never launch another one.
  check(await send(ctx, workId, a.run_id, x));
  check(
    (
      await tx.query(
        "UPDATE torchling_governance.a_w5_work_attempts SET exec_state='running',waiting_for_user_id=NULL,waiting_question_id=NULL,ended_at=NULL,updated_at=now() WHERE id=$1 AND is_current",
        [id],
      )
    ).rowCount === 1,
  );
  await gate(ctx, JSON.stringify([org, spaceId, workId]));
  if ("exceptionId" in x)
    await tx.query(
      `INSERT INTO torchling_governance.a_w5_work_exception_resolutions(id,org,space_id,work_id,attempt_id,exception_id,resolved_by,resolution_note) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [randomUUID(), org, spaceId, workId, id, x.exceptionId, userId, x.resolutionNote],
    );
  await tx.query(
    `INSERT INTO torchling_governance.a_w5_work_attempt_events(id,org,space_id,work_id,attempt_id,seq,event_id,payload_digest,event_kind)
 SELECT $1,$2,$3,$4,$5,coalesce(max(seq),0)+1,$6,$7,$8 FROM torchling_governance.a_w5_work_attempt_events WHERE attempt_id=$5`,
    [
      randomUUID(),
      org,
      spaceId,
      workId,
      id,
      x.requestId,
      hash(x),
      "questionId" in x ? "input_replied" : "reconciled",
    ],
  );
  return { ok: true, replayed: false };
}
