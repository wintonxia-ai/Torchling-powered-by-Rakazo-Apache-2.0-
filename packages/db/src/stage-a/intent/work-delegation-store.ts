import { createHash, randomUUID } from "node:crypto";
import type { Ref, Scope } from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "pg";
import { z } from "zod";

type Db = Pick<PoolClient, "query">;
type Session = { tx: Db; org: string; spaceId: string; userId: string };
type InputRef = Ref & { kind: string };
type Slot = {
  workId: string;
  dispatchId: string;
  parentRunId: string;
  partKey: string;
  memberBotId: string;
  memberBotName: string;
  leadBotId: string;
  aiOrgId: string;
  runRole: string;
  objective: string;
  expectedOutput: string;
  required: boolean;
  inputRefs: readonly InputRef[];
  skillRefs: readonly { skillId: string; version: string }[];
  idempotencyKey: string;
  ancestors: readonly string[];
  digest: string;
  id: string;
};

export async function delegationChain(
  db: Db,
  s: Scope,
  work: string,
  dispatch: string,
  run: string,
) {
  const { rows } = await db.query<{ ancestor_ids: string[] }>(
    `select p.ancestor_ids from torchling_governance.a_context_pin p
 where p.org=$1 and p.space_id=$2 and p.subject_id=$3 and p.work_id=$4 and p.dispatch_id=$5
 and p.bot_id=$6 and ((p.step_key=$7 and p.dispatch_id=$7) or exists(
 select 1 from torchling_governance.a_work_delegation_attempts t where t.org=p.org and t.space_id=p.space_id
 and t.work_id::text=p.work_id and t.child_task_id=p.step_key and t.child_run_id=$7 and t.member_bot_id=p.bot_id))`,
    [s.orgId, s.spaceId, s.userId, work, dispatch, s.botId, run],
  );
  if (rows.length !== 1 || !rows[0]) throw new ClientError("FORBIDDEN", "原始派发锁版不可核实");
  return rows[0].ancestor_ids;
}
const refSchema = z.object({
  kind: z.string(),
  id: z.string(),
  rev: z.string(),
  digest: z.string(),
});
type Lineage = { member: string; active: boolean; inputs: unknown; outputs: unknown };
export function verifyLineage(
  refs: readonly InputRef[],
  prior: Lineage[],
  target: string,
  role: string,
) {
  const seen = new Set<string>();
  const visit = (ref: InputRef) => {
    if (ref.kind !== "delegation_output" || seen.has(JSON.stringify(ref))) return;
    const row = prior.find(
      (p) =>
        p.active &&
        z
          .array(refSchema)
          .parse(p.outputs)
          .some(
            (o) =>
              o.kind === ref.kind &&
              o.id === ref.id &&
              o.rev === ref.rev &&
              o.digest === ref.digest,
          ),
    );
    if (!row) throw new ClientError("CONFLICT", "原稿不可用，请核对版本", "OUTPUT_NOT_AVAILABLE");
    if (row.member === target && (role === "verifier" || role === "reviewer"))
      throw new ClientError("FORBIDDEN", "作者不能复核自己的产物", "SELF_REVIEW_FORBIDDEN");
    seen.add(JSON.stringify(ref));
    for (const input of z.array(refSchema).parse(row.inputs)) visit(input);
  };
  for (const ref of refs) visit(ref);
}

type Attempt = {
  delegationId: string;
  attemptId: string;
  childRunId: string;
  childTaskId: string;
  attemptNo: number;
};
type Prior = Attempt & {
  payload_digest: string;
  state: string;
  key_match: boolean;
  usage_state: string;
};
export function checkSlot(old: Prior, digest: string, retry: boolean) {
  if (old.key_match) {
    if (old.payload_digest !== digest)
      throw new ClientError("CONFLICT", "请求编号已用于其他分工", "REQUEST_ID_REUSED");
    return "replay";
  }
  if (
    retry &&
    old.payload_digest === digest &&
    ["failed", "timeout", "stopped"].includes(old.state) &&
    old.usage_state === "released"
  )
    return "retry";
  throw new ClientError("CONFLICT", "本轮分工已占用", "DELEGATION_SLOT_OCCUPIED");
}
// Caller holds the order row lock. Only an explicit request after a proven release may retry.
export async function reserveSlot(c: Session, x: Slot, retry: boolean) {
  const { tx, org, spaceId, userId } = c;
  // Scope replay keys to the same principal and order, including retained retry attempts.
  const bytes = createHash("sha256")
    .update(JSON.stringify([org, spaceId, userId, x.workId, x.idempotencyKey]))
    .digest("hex");
  const attemptId = [
    bytes.slice(0, 8),
    bytes.slice(8, 12),
    "8" + bytes.slice(13, 16),
    "a" + bytes.slice(17, 20),
    bytes.slice(20, 32),
  ].join("-");
  const {
    rows: [old],
  } = await tx.query<Prior>(
    `select d.id as "delegationId",d.payload_digest,t.state,t.usage_state,
 t.id as "attemptId",t.child_run_id as "childRunId",t.child_task_id as "childTaskId",t.attempt_no as "attemptNo",
 t.id=$5::uuid as key_match
 from torchling_governance.a_work_delegations d join torchling_governance.a_work_delegation_attempts t on t.delegation_id=d.id
 where d.org=$1 and d.space_id=$2 and d.actor_id=$3 and d.work_id=$4
 and (t.id=$5::uuid or (d.dispatch_id=$6 and d.part_key=$7 and d.round=1 and t.attempt_no=d.active_attempt_no))
 order by key_match desc limit 1 for update of d,t`,
    [org, spaceId, userId, x.workId, attemptId, x.dispatchId, x.partKey],
  );
  if (old && checkSlot(old, x.digest, retry) === "replay") return { attempt: old, replayed: true };
  const delegationId = old?.delegationId ?? x.id,
    attemptNo = (old?.attemptNo ?? 0) + 1;
  if (!old)
    await tx.query(
      `insert into torchling_governance.a_work_delegations
 (id,org,space_id,work_id,dispatch_id,parent_run_id,actor_id,lead_bot_id,ai_org_id,part_key,
 member_bot_id,member_bot_name,run_role,objective,input_refs,skill_refs,expected_output,required,
 idempotency_key,payload_digest,ancestor_ids,state)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,'queued')`,
      [
        delegationId,
        org,
        spaceId,
        x.workId,
        x.dispatchId,
        x.parentRunId,
        userId,
        x.leadBotId,
        x.aiOrgId,
        x.partKey,
        x.memberBotId,
        x.memberBotName,
        x.runRole,
        x.objective,
        JSON.stringify(x.inputRefs),
        JSON.stringify(x.skillRefs),
        x.expectedOutput,
        x.required,
        x.idempotencyKey,
        x.digest,
        x.ancestors,
      ],
    );
  else
    await tx.query(
      "update torchling_governance.a_work_delegations set active_attempt_no=$2,state='queued',updated_at=clock_timestamp() where id=$1",
      [delegationId, attemptNo],
    );
  const attempt = {
    delegationId,
    attemptId,
    childTaskId: randomUUID(),
    childRunId: randomUUID(),
    attemptNo,
  };
  await tx.query(
    `insert into torchling_governance.a_work_delegation_attempts
 (id,delegation_id,org,space_id,work_id,attempt_no,child_task_id,child_run_id,member_bot_id,state)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued')`,
    [
      attempt.attemptId,
      delegationId,
      org,
      spaceId,
      x.workId,
      attemptNo,
      attempt.childTaskId,
      attempt.childRunId,
      x.memberBotId,
    ],
  );
  return { attempt, replayed: false };
}
type Result = {
  state: "returned" | "failed" | "timeout" | "reconciling";
  output?: string;
  pin?: string;
  receipt?: string;
  refs?: InputRef[];
  evidence: InputRef[];
  code?: string;
  usage: string;
  hold?: string;
  cost: string | null;
};
export async function advanceAttempt(tx: Db, a: Attempt, next: "accepted" | "running" | Result) {
  const state = typeof next === "string" ? next : next.state;
  const accepted = next === "accepted" ? randomUUID() : null;
  const allowed =
    next === "accepted"
      ? ["queued"]
      : next === "running"
        ? ["accepted"]
        : state === "returned"
          ? ["running"]
          : ["queued", "accepted", "running"];
  const changed = await tx.query(
    `update torchling_governance.a_work_delegations set state=$3,updated_at=clock_timestamp()
 where id=$1 and active_attempt_no=$2 and state=any($4)`,
    [a.delegationId, a.attemptNo, state, allowed],
  );
  if (!changed.rowCount) throw new ClientError("CONFLICT", "该尝试已经结束");
  const result = typeof next === "object" ? next : null;
  const saved = await tx.query(
    `update torchling_governance.a_work_delegation_attempts set state=$3,
 accepted_receipt_id=coalesce(accepted_receipt_id,$5),accepted_at=case when $3='accepted' then clock_timestamp() else accepted_at end,
 completed_at=case when $3 not in ('running','accepted') then clock_timestamp() end,updated_at=clock_timestamp(),
 result_receipt_id=$6,output_summary=$7,output_refs=$8,evidence_refs=$9,usage_hold_digest=$10,usage_state=$11,cost_micros=$12,
 failure_code=$13,position_pin_digest=$14,gaps=$15
 where id=$1 and delegation_id=$2 and state=any($4)`,
    [
      a.attemptId,
      a.delegationId,
      state,
      allowed,
      accepted,
      result?.receipt,
      result?.output,
      JSON.stringify(result?.refs ?? []),
      JSON.stringify(result?.evidence ?? []),
      result?.hold,
      result?.usage ?? "pending",
      result?.cost,
      result?.code,
      result?.pin,
      JSON.stringify(result?.code ? ["本次执行未取得可核交回结果"] : []),
    ],
  );
  if (!saved.rowCount) throw new ClientError("CONFLICT", "尝试已失效");
  return accepted;
}

export async function delegationRows(c: Session, work: string) {
  const rows = await c.tx.query(
    `select d.id as "delegationId",d.dispatch_id as "dispatchId",d.member_bot_id as member,
 d.member_bot_name as "memberBotName",d.run_role as "runRole",d.required,d.input_refs as inputs,d.part_key as "partKey",
 t.id as "attemptId",t.attempt_no as "attemptNo",t.child_task_id as "childTaskId",t.child_run_id as "childRunId",t.state,
 t.accepted_receipt_id as "acceptedReceiptId",t.accepted_at as "acceptedAt",t.result_receipt_id as "resultReceiptId",
 t.completed_at as "completedAt",t.output_summary as "outputSummary",t.output_refs as outputs,t.evidence_refs as "evidenceRefs",
 t.gaps,t.usage_state as "usageState",t.cost_micros as "costMicros",t.failure_code as "failureCode",
 t.attempt_no=d.active_attempt_no as current,
 exists(select from torchling_governance.ai_org_members m join public.bots b on b.id=m.bot
 where m.ai_org=d.ai_org_id and m.bot=d.member_bot_id and b."archivedAt" is null and b."userId"=d.actor_id and b."spaceId"=d.space_id) as active
 from torchling_governance.a_work_delegations d join torchling_governance.a_work_delegation_attempts t on d.id=t.delegation_id
 where d.org=$1 and d.space_id=$2 and d.work_id=$3 order by d.created_at,t.attempt_no`,
    [c.org, c.spaceId, work],
  );
  return z
    .array(
      z.object({
        delegationId: z.string(),
        dispatchId: z.string(),
        member: z.string(),
        memberBotName: z.string(),
        runRole: z.string(),
        required: z.boolean(),
        inputs: z.array(refSchema),
        partKey: z.string(),
        attemptId: z.string(),
        attemptNo: z.number(),
        childTaskId: z.string(),
        childRunId: z.string(),
        state: z.string(),
        acceptedReceiptId: z.string().nullable(),
        acceptedAt: z.date().nullable(),
        resultReceiptId: z.string().nullable(),
        completedAt: z.date().nullable(),
        outputSummary: z.string().nullable(),
        outputs: z.array(refSchema),
        evidenceRefs: z.array(refSchema),
        gaps: z.array(z.string()),
        usageState: z.string(),
        costMicros: z.string().nullable(),
        failureCode: z.string().nullable(),
        current: z.boolean(),
        active: z.boolean(),
      }),
    )
    .parse(rows.rows);
}
export async function workUsage(c: Session, work: string) {
  const { rows } = await c.tx.query<{
    run: string;
    state: string;
    hold: string;
    receipt: string | null;
    usage: unknown;
  }>(
    `select h.run_id as run,h.state,h.reservation_digest as hold,h.settled_usage_id as receipt,
  coalesce(jsonb_agg(jsonb_build_array(u.id,u."costUsd",coalesce(u."totalTokens",u."inputTokens"+u."outputTokens"+coalesce(u."cacheReadTokens",0)+coalesce(u."cacheWriteTokens",0))) order by u."createdAt",u.id) filter(where u.id is not null),'[]') as usage
  from torchling_governance.a_cost_hold h left join public.usage_records u
  on u."runId"=h.run_id and u."spaceId"=h.space_id and u."userId"=h.actor
  where h.org=$1 and h.space_id=$2 and h.actor=$3 and h.root_id=$4 and h.action='inference'
  group by h.run_id,h.state,h.reservation_digest,h.settled_usage_id`,
    [c.org, c.spaceId, c.userId, work],
  );
  return rows.map(({ usage, receipt, ...row }) => {
    const parts = z
      .array(z.tuple([z.string(), z.number().nullable(), z.number().nullable()]))
      .parse(usage);
    // Match billing.combineUsage's ordered receipt, including every tool round trip.
    const key =
      parts.length === 1
        ? parts[0]?.[0]
        : "usage-" + createHash("sha256").update(JSON.stringify(parts)).digest("hex");
    const records = key === receipt ? parts.length : 0;
    const cost =
      records && parts.every((p) => p[1] !== null)
        ? String(parts.reduce((n, p) => n + Math.ceil((p[1] ?? 0) * 1e6), 0))
        : null;
    return { ...row, records, cost };
  });
}
