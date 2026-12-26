import { randomUUID } from "node:crypto";
import type {
  CrossArtifact,
  CrossCommand,
  CrossGraph,
  CrossPayload,
} from "@rakazo/contracts/stage-a";
import { crossAuditCursor } from "@rakazo/contracts/stage-a";
import { bestEffort } from "@rakazo/logging";
import type { PrismaClient } from "../../database/client.js";
import {
  compatible,
  edgeAt,
  fingerprint,
  forbidden,
  handoff,
  incoming,
  nodeAt,
  outgoing,
  progress,
  projectPayload,
  revoked,
  sorted,
  stale,
  WorkflowFailure,
} from "./graph.js";
import type { Access, ActorScope, Delivery, Flow, Run } from "./store.js";
import {
  access,
  assertLive,
  design,
  forbiddenSpace,
  liveWorkflow,
  Session,
  visibleFlow,
} from "./store.js";

export type { ActorScope };
export { WorkflowFailure };

type Start = Extract<CrossCommand, { action: "start" }>;
type Step = Extract<CrossCommand, { runId: string }>;
type Artifact = {
  id: string;
  version: number;
  hash: string;
  owner: string;
  spaceId: string;
  storageKey: string;
  name: string;
  botId: string | null;
};
async function artifact(s: Session, space: string, ref: string, version?: number, owner?: string) {
  await s.space(space);
  const [file] = await s.query<Artifact>(
    `SELECT ar.id,ar.version,ar.hash,ar."userId" AS owner,ar."spaceId",ar."storageKey",ar.name,ar."botId"
 FROM public.artifacts ar JOIN public.spaces p ON p.id=ar."spaceId" AND p."organizationId"=$1
 JOIN public.space_members sm ON sm."spaceId"=p.id AND sm."userId"=ar."userId"
 JOIN public.member m ON m."organizationId"=$1 AND m."userId"=ar."userId" JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE ar.id=$2 AND ar."spaceId"=$3 AND ar.version=$4::int AND p."pausedAt" IS NULL AND p."deletingAt" IS NULL
 AND ar."groupId" IS NULL AND ar."meetingSessionId" IS NULL AND ar."mimeType" NOT LIKE '%;profile=%'
 AND ar.hash ~ '^[a-f0-9]{64}$' AND ar.size BETWEEN 0 AND 10485760`,
    s.org,
    ref,
    space,
    version ?? null,
  );
  await s.space(s.actor.spaceId);
  if (!file || (owner && file.owner !== owner)) return revoked();
  return file;
}
async function start(s: Session, w: Flow, c: Start) {
  // Session.init holds the flow lock. Resolve the caller's receipt before assigning a run.
  const key = c.idempotencyKey;
  const digest = key ? fingerprint(c) : null;
  if (key) {
    const [prior] = await s.query<{
      params_digest: string;
      result_json: Receipt & { flowId: string };
    }>(
      `SELECT params_digest,result_json FROM a_cross_org_run_idempotency
 WHERE org=$1 AND actor_user_id=$2 AND action='start' AND target_ref=$3 AND idempotency_key=$4::uuid`,
      s.org,
      s.uid,
      w.id,
      key,
    );
    if (prior) {
      if (prior.params_digest !== digest)
        throw new WorkflowFailure(409, "IDEMPOTENCY_CONFLICT", "请求编号已用于其他操作");
      return prior.result_json;
    }
  }
  const node = nodeAt(w.canonical_graph_json, c.startNodeId);
  const id = randomUUID();
  if (c.authVersion !== undefined && c.authVersion !== w.auth_version) stale();
  if (incoming(w.canonical_graph_json, c.startNodeId).length) forbidden();
  const f = c.payload.artifactRef
    ? await artifact(s, node.spaceId, c.payload.artifactRef, c.artifactVersion, s.uid)
    : null;
  await s.space(node.spaceId);
  await s.exec(
    `INSERT INTO a_cross_org_workflow_runs
 (id,org,workflow_id,workflow_auth_version,graph_digest,effective_auth_version,effective_graph_digest,graph_snapshot,starter_user_id,starter_space_id,starter_bot_id,start_node_id,title,active_node_ids,state,artifact_status)
 SELECT $1::uuid,org,id,auth_version,graph_digest,auth_version,graph_digest,canonical_graph_json,$4,$5,$6,$7,$8,ARRAY[$7]::text[],'running',$9
 FROM a_cross_org_workflows WHERE org=$2 AND id=$3::uuid`,
    id,
    s.org,
    w.id,
    s.uid,
    node.spaceId,
    c.starterBotId ?? null,
    node.nodeId,
    c.payload.title,
    f ? "attached" : "none",
  );
  const scope = f
    ? JSON.stringify({
        id: f.id,
        version: f.version,
        hash: f.hash,
        spaceId: f.spaceId,
        owner: f.owner,
      })
    : null;
  await s.exec(
    "INSERT INTO a_cross_org_run_master_payloads(org,run_id,starter_user_id,starter_space_id,master_payload_json,artifact_scope) VALUES($1,$2::uuid,$3,$4,$5::jsonb,$6::jsonb)",
    s.org,
    id,
    s.uid,
    node.spaceId,
    JSON.stringify(c.payload),
    scope,
  );
  await s.audit(w.id, "run_started", "已发起跨组织任务", id);
  const receipt = {
    status: 200 as const,
    flowId: w.id,
    runId: id,
    runRevision: 1,
    message: "任务已发起",
  };
  if (key)
    await s.exec(
      `INSERT INTO a_cross_org_run_idempotency(org,actor_user_id,run_id,action,target_ref,idempotency_key,params_digest,result_status,result_json)
 VALUES($1,$2,$3::uuid,'start',$4,$5::uuid,$6,200,$7::jsonb)`,
      s.org,
      s.uid,
      id,
      w.id,
      key,
      digest,
      JSON.stringify(receipt),
    );
  return receipt;
}
function authorize(a: Access, w: Flow, r: Run, c: Step, uid: string, approvalEdge?: string) {
  const g = r.graph_snapshot;
  if (c.action === "advance" || c.action === "complete_node") {
    const n = nodeAt(g, c.action === "advance" ? edgeAt(g, c.edgeId).fromNodeId : c.nodeId);
    if (
      !a.admin &&
      (!a.member(n.spaceId) || (n.assigneeUserId && n.assigneeUserId !== uid && !a.owns(n.spaceId)))
    )
      forbidden();
    return n.nodeId;
  }
  if (c.action === "approve") {
    const e = edgeAt(g, c.edgeId ?? approvalEdge ?? stale());
    if (!a.admin && !a.owns(nodeAt(g, e.toNodeId).spaceId)) forbidden();
    return e.edgeId;
  }
  if (c.action === "revoke_artifact") {
    if (uid !== r.starter_user_id && !a.admin) forbidden();
  } else if (!a.manage(w)) forbidden();
  return "run";
}
type Receipt = { status: 200; runId: string; runRevision: number; message: string };
async function step(s: Session, a: Access, w: Flow, c: Step) {
  const [r] = await s.runs(w.id, c.runId);
  if (!r) return forbidden();
  const pinned =
    c.action === "approve" && c.deliveryId
      ? (await s.deliveries(r.id)).find((d) => d.id === c.deliveryId)
      : undefined;
  if (
    c.action === "approve" &&
    c.deliveryId &&
    (!pinned || (c.edgeId && c.edgeId !== pinned.edge_id))
  )
    forbidden();
  const target = authorize(a, w, r, c, s.uid, pinned?.edge_id);
  const idem =
    c.action !== "advance" && c.action !== "revoke_artifact"
      ? [s.org, s.uid, r.id, c.action, target, c.idempotencyKey]
      : null;
  if (idem) {
    const [prior] = await s.query<{ params_digest: string; result_json: Receipt }>(
      `SELECT params_digest,result_json FROM a_cross_org_run_idempotency
 WHERE org=$1 AND actor_user_id=$2 AND run_id=$3::uuid AND action=$4 AND target_ref=$5 AND idempotency_key=$6::uuid`,
      ...idem,
    );
    if (prior) {
      if (prior.params_digest !== fingerprint(c))
        throw new WorkflowFailure(409, "IDEMPOTENCY_CONFLICT", "请求编号已用于其他操作");
      return prior.result_json;
    }
  }
  const locked = await s.query<{ revision: number }>(
    "SELECT revision FROM a_cross_org_workflow_runs WHERE org=$1 AND id=$2::uuid FOR UPDATE",
    s.org,
    r.id,
  );
  if (
    !locked.length ||
    locked[0]?.revision !== r.revision ||
    (c.runRevision !== undefined && r.revision !== c.runRevision)
  )
    stale();
  await s.query(
    "SELECT id FROM a_cross_org_run_deliveries WHERE org=$1 AND run_id=$2::uuid ORDER BY id FOR UPDATE",
    s.org,
    r.id,
  );
  const ds = await s.deliveries(r.id);
  const g = r.graph_snapshot;
  let {
    active_node_ids: active,
    completed_node_ids: completed,
    state,
    effective_auth_version: version,
    effective_graph_digest: digest,
    artifact_status: attachment,
  } = r;
  const wasPaused = state === "paused_by_revoke";
  let action = "run_advanced";
  if (c.action === "cancel_run" || c.action === "revoke_artifact") {
    const cancel = c.action === "cancel_run";
    action = cancel ? "run_cancelled" : "artifact_revoked";
    state = cancel ? "cancelled" : "paused_by_revoke";
    if (!cancel) attachment = "revoked";
    await s.exec(
      `UPDATE a_cross_org_run_deliveries SET delivery_state=$3,updated_at=now() WHERE org=$1 AND run_id=$2::uuid AND delivery_state IN ('pending_review','paused_by_revoke')`,
      s.org,
      r.id,
      cancel ? "cancelled" : "paused_by_revoke",
    );
  } else {
    await assertLive(s, w, a);
    if (attachment === "revoked") revoked();
    if (c.action === "resume_run") {
      if (!wasPaused) stale();
      if (!compatible(g, w.canonical_graph_json))
        throw new WorkflowFailure(409, "RUN_SNAPSHOT_INCOMPATIBLE", "流程已变更，无法恢复原交付");
      const changed = version !== w.auth_version;
      if (changed) {
        const retry = ds
          .filter(
            (d) =>
              d.workflow_auth_version === version &&
              (d.delivery_state === "paused_by_revoke" ||
                (d.delivery_state === "delivered" &&
                  !completed.includes(d.to_node_id) &&
                  !active.includes(d.to_node_id))),
          )
          .map((d) => d.from_node_id);
        active = sorted([...active, ...retry]);
        completed = completed.filter((id) => !retry.includes(id));
        version = w.auth_version;
        digest = w.graph_digest;
      }
      if (attachment === "attached") await verifyResources(s, r, ds);
      action = "run_resumed";
      state = active.length ? "running" : "waiting_review";
    } else {
      if (wasPaused || w.auth_version !== version || w.graph_digest !== digest) revoked();
      if (c.action === "complete_node") {
        if (!active.includes(target) || outgoing(g, target).length) stale();
        active = active.filter((k) => k !== target);
        completed.push(target);
        state = active.length
          ? "running"
          : ds.some((d) => d.delivery_state === "pending_review")
            ? "waiting_review"
            : "completed";
        action = "node_completed";
      } else {
        if (c.action !== "advance" && c.action !== "approve") return stale();
        const edge = edgeAt(g, c.edgeId ?? target);
        if (c.action === "advance" && c.fromNodeId && c.fromNodeId !== edge.fromNodeId) stale();
        const current = ds.filter(
          (d) =>
            d.workflow_auth_version === version &&
            d.edge_id === edge.edgeId &&
            d.delivery_state !== "cancelled",
        );
        if (c.action === "approve") {
          const d = current.find((d) => d.delivery_state === "pending_review");
          if (!d || d.graph_digest !== digest || (c.deliveryId && d.id !== c.deliveryId))
            return stale();
          if (
            (await s.exec(
              `UPDATE a_cross_org_run_deliveries SET approved_by=$3,approved_at=now(),approval_state='approved',delivery_state='delivered',updated_at=now()
 WHERE org=$1 AND id=$2::uuid AND delivery_state='pending_review'`,
              s.org,
              d.id,
              s.uid,
            )) !== 1
          )
            forbidden();
          action = "run_approved";
        } else {
          if (!active.includes(edge.fromNodeId) || current.length) stale();
          if (await deliver(s, r, ds, c, edge)) attachment = "attached";
        }
        const next = progress(g, active, completed, version, await s.deliveries(r.id));
        active = next.active;
        completed = next.completed;
        state = next.state;
      }
    }
  }
  if (
    (await s.exec(
      `UPDATE a_cross_org_workflow_runs SET revision=revision+1,updated_at=now(),state=$4,active_node_ids=$5::text[],completed_node_ids=$6::text[],
 effective_auth_version=$7::int,effective_graph_digest=$8,artifact_status=$9,
 artifact_revoked_at=CASE WHEN $9='revoked' THEN now() ELSE artifact_revoked_at END,
 pause_reason=CASE WHEN $4='paused_by_revoke' THEN 'artifact_revoked' END WHERE org=$1 AND id=$2::uuid AND revision=$3::int`,
      s.org,
      r.id,
      r.revision,
      state,
      active,
      completed,
      version,
      digest,
      attachment,
    )) !== 1
  )
    stale();
  if (c.action === "resume_run")
    await s.exec(
      `UPDATE a_cross_org_run_deliveries SET delivery_state=CASE WHEN workflow_auth_version=$3::int THEN 'pending_review' ELSE 'cancelled' END,updated_at=now()
 WHERE org=$1 AND run_id=$2::uuid AND delivery_state='paused_by_revoke'`,
      s.org,
      r.id,
      version,
    );
  const result = {
    flowId: w.id,
    status: 200 as const,
    runId: r.id,
    runRevision: r.revision + 1,
    message: "任务状态已更新",
  };
  if (idem)
    await s.exec(
      `INSERT INTO a_cross_org_run_idempotency(org,actor_user_id,run_id,action,target_ref,idempotency_key,params_digest,result_status,result_json)
 VALUES($1,$2,$3::uuid,$4,$5,$6::uuid,$7,200,$8::jsonb)`,
      ...idem,
      fingerprint(c),
      JSON.stringify(result),
    );
  await s.audit(w.id, action, result.message, r.id);
  if (state === "completed") await s.audit(w.id, "run_completed", "任务已完成", r.id);
  return result;
}
type Master = {
  master_payload_json: CrossPayload;
  artifact_scope: { id: string; version: number; hash: string; spaceId: string } | null;
};
async function master(s: Session, r: Run) {
  return (
    await s.query<Master>(
      "SELECT master_payload_json,artifact_scope FROM a_cross_org_run_master_payloads WHERE org=$1 AND run_id=$2::uuid",
      s.org,
      r.id,
    )
  )[0];
}
async function verifyResources(s: Session, r: Run, ds: Delivery[]) {
  const original = (await master(s, r))?.artifact_scope;
  if (!original && !ds.some((d) => d.artifact_version)) revoked();
  if (
    original &&
    (await artifact(s, original.spaceId, original.id, original.version)).hash !== original.hash
  )
    revoked();
  for (const d of ds) {
    const ref = d.delivered_payload_json?.artifactRef;
    if (
      ref &&
      (await artifact(s, d.source_space_id, ref, d.artifact_version ?? undefined)).hash !==
        d.artifact_hash
    )
      revoked();
  }
}
async function deliver(
  s: Session,
  r: Run,
  ds: Delivery[],
  c: Extract<Step, { action: "advance" }>,
  edge: CrossGraph["edges"][number],
) {
  const from = nodeAt(r.graph_snapshot, edge.fromNodeId),
    to = nodeAt(r.graph_snapshot, edge.toNodeId);
  const prior = ds.filter(
    (d) =>
      d.to_node_id === from.nodeId &&
      d.delivery_state === "delivered" &&
      d.workflow_auth_version === r.effective_auth_version,
  );
  const hops = prior.length
    ? prior
        .map((d) => handoff(d.hop_chain, from.assigneeBotId, to.assigneeBotId))
        .sort((a, b) => b.length - a.length)[0]
    : handoff([], from.assigneeBotId, to.assigneeBotId);
  const original = from.nodeId === r.start_node_id ? await master(s, r) : undefined;
  const payload = projectPayload(
    original
      ? { ...original.master_payload_json, ...c.payload }
      : (c.payload ?? prior[0]?.delivered_payload_json ?? { title: r.title }),
    edge,
  );
  const source = original?.artifact_scope;
  const f = payload.artifactRef
    ? await artifact(
        s,
        from.spaceId,
        payload.artifactRef,
        c.artifactVersion ?? source?.version,
        s.uid,
      )
    : null;
  if (f && source && f.id === source.id && f.hash !== source.hash) revoked();
  const late =
    to.joinMode === "any" &&
    (r.active_node_ids.includes(to.nodeId) || r.completed_node_ids.includes(to.nodeId));
  const id = randomUUID();
  await s.exec(
    `INSERT INTO a_cross_org_run_deliveries
 (id,org,workflow_id,run_id,workflow_auth_version,graph_digest,edge_id,from_node_id,to_node_id,source_space_id,target_space_id,idempotency_key,allowed_fields,require_review,approval_state,delivery_state,hop_chain,actor_user_id)
 VALUES($1::uuid,$2,$3::uuid,$4::uuid,$5::int,$6,$7,$8,$9,$10,$11,$12::uuid,$13::text[],$14,$15,$16,$17::text[],$18)`,
    id,
    s.org,
    r.workflow_id,
    r.id,
    r.effective_auth_version,
    r.effective_graph_digest,
    edge.edgeId,
    from.nodeId,
    to.nodeId,
    from.spaceId,
    to.spaceId,
    c.idempotencyKey,
    edge.allowedFields,
    edge.requireReview,
    edge.requireReview ? "pending" : "not_required",
    late ? "superseded_any" : edge.requireReview ? "pending_review" : "delivered",
    hops,
    s.uid,
  );
  await s.exec(
    `INSERT INTO a_cross_org_run_delivery_payloads(org,delivery_id,source_space_id,target_space_id,delivered_payload_json,artifact_version,artifact_hash)
 VALUES($1,$2::uuid,$3,$4,$5::jsonb,$6::int,$7)`,
    s.org,
    id,
    from.spaceId,
    to.spaceId,
    JSON.stringify(payload),
    f?.version ?? null,
    f?.hash ?? null,
  );
  return !!f;
}

export async function crossArtifact(
  db: PrismaClient,
  actor: ActorScope,
  q: CrossArtifact,
  hash?: string,
) {
  return transaction(
    db,
    actor,
    q.flowId,
    async (s) => {
      const w = await s.flow(q.flowId);
      await s.pairs(w.canonical_graph_json);
      const a = await access(s);
      await assertLive(s, w, a);
      const [r] = await s.runs(w.id, q.runId);
      if (
        r?.artifact_status !== "attached" ||
        !["completed", "running", "waiting_review"].includes(r.state) ||
        r.effective_auth_version !== w.auth_version ||
        r.effective_graph_digest !== w.graph_digest
      )
        return revoked();
      const d = (await s.deliveries(r.id)).find(
        (x) =>
          x.edge_id === q.edgeId &&
          x.to_node_id === q.nodeId &&
          x.delivery_state === "delivered" &&
          x.workflow_auth_version === w.auth_version &&
          x.graph_digest === w.graph_digest &&
          x.artifact_version === q.artifactVersion,
      );
      if (
        !d?.delivered_payload_json?.artifactRef ||
        !(a.admin || a.member(d.target_space_id) || a.owns(d.target_space_id))
      )
        return revoked();
      const f = await artifact(
        s,
        d.source_space_id,
        d.delivered_payload_json.artifactRef,
        q.artifactVersion,
      );
      if (f.hash !== d.artifact_hash || (hash !== undefined && hash !== f.hash)) revoked();
      if (hash) await s.audit(w.id, "artifact_opened", "已读取授权产物", r.id);
      return f;
    },
    "artifact_download",
  );
}

async function transaction<T>(
  db: PrismaClient,
  actor: ActorScope,
  id: string | undefined,
  fn: (s: Session) => Promise<T>,
  entry = "workflow_api",
) {
  try {
    return await db.$transaction(
      async (tx) => {
        const s = new Session(tx, actor);
        await s.init(id);
        return fn(s);
      },
      { timeout: 30000, isolationLevel: "ReadCommitted" },
    );
  } catch (err) {
    const code = err instanceof Error ? JSON.stringify(err) + err.message : String(err);
    if (/55P03|lock timeout|40P01/.test(code))
      throw new WorkflowFailure(503, "LOCK_TIMEOUT_RETRY", "当前有任务正在提交，请稍后重试");
    const denied =
      err instanceof WorkflowFailure
        ? err
        : /42501|row-level security/.test(code)
          ? new WorkflowFailure(403, "WORKFLOW_DESIGN_FORBIDDEN", "当前没有操作此流程的权限")
          : null;
    if (!denied) throw err;
    if (denied.status === 403)
      await bestEffort(
        "record refused workflow request",
        db.$transaction(async (tx) => {
          const s = new Session(tx, actor);
          await s.init();
          await s.exec(
            `INSERT INTO a_cross_space_block_events(event_id,org,workflow_id,actor_user_id,entry_point,reason_code,summary_zh,dedupe_key)
 VALUES(gen_random_uuid(),$1,(SELECT id FROM a_cross_org_workflows WHERE org=$1 AND id=$2::uuid),$3,$4,$5,$6,gen_random_uuid()::text)`,
            s.org,
            id ?? null,
            s.uid,
            entry,
            denied.reason,
            denied.message,
          );
        }),
      );
    throw denied;
  }
}
export function commandCrossWorkflow(db: PrismaClient, actor: ActorScope, c: CrossCommand) {
  const id = c.action === "create" ? randomUUID() : c.flowId;
  return transaction(db, actor, id, async (s) => {
    if (c.action !== "start" && !("runId" in c)) return design(s, id, c);
    const w = await s.flow(id);
    const a = await access(s);
    if (a.admin && !visibleFlow(w, a.visible)) forbiddenSpace();
    if (c.action === "start") {
      await assertLive(s, w, a);
      return start(s, w, c);
    }
    return step(s, a, w, c);
  });
}
export function readCrossWorkflows(db: PrismaClient, actor: ActorScope) {
  return transaction(db, actor, undefined, async (s) => {
    const flows = await s.flows();
    const a = await access(s);
    const result = [];
    for (const w of flows) {
      const visible = visibleFlow(w, a.visible);
      const live = w.status === "active" && (await liveWorkflow(s, w, a));
      if (!visible && !live && (w.status !== "pending_peer" || !(await liveWorkflow(s, w, a))))
        continue;
      const runs = visible || live ? await s.runs(w.id) : [];
      const active = [];
      for (const r of runs.filter((r) => !["cancelled", "completed"].includes(r.state))) {
        active.push({
          r,
          deliveries: await s.deliveries(r.id),
          version: (await master(s, r))?.artifact_scope?.version,
        });
      }
      const grants = live
        ? await s.query<{ edge_id: string }>(
            "SELECT edge_id FROM a_cross_space_edge_grants WHERE org=$1 AND workflow_id=$2::uuid AND workflow_auth_version=$3::int AND graph_digest=$4",
            s.org,
            w.id,
            w.auth_version,
            w.graph_digest,
          )
        : [];
      result.push({
        w,
        runs: active,
        consents: await s.consents(w),
        grants: grants.map((x) => x.edge_id),
      });
    }
    return { access: a, flows: result, uid: s.uid };
  });
}
export function crossWorkflowTitle(db: PrismaClient, actor: ActorScope, id: string) {
  return transaction(db, actor, undefined, async (s) => {
    const w = await s.flow(id);
    const a = await access(s);
    if (!visibleFlow(w, a.visible) && !(await liveWorkflow(s, w, a))) forbiddenSpace();
    return w.name;
  });
}
type AuditItem = {
  sourceKind: "audit" | "block";
  seq: number;
  createdAt: string;
  eventId: string;
  actorName: string;
  action: string;
  allowed: boolean;
  summaryZh: string;
  detail: unknown;
};
export function readCrossAudit(
  db: PrismaClient,
  actor: ActorScope,
  id: string,
  limit: number,
  cursor?: string,
) {
  return transaction(db, actor, undefined, async (s) => {
    const w = await s.flow(id);
    if (!(await access(s)).manage(w)) forbidden();
    const p = cursor ? Buffer.from(cursor, "base64url").toString().split("|") : null;
    const key = p ? crossAuditCursor.safeParse([p[0], p[1], Number(p[2])]) : null;
    if (key && (!key.success || p?.length !== 3))
      throw new WorkflowFailure(400, "INVALID_CURSOR", "分页标记无效");
    const items = await s.query<AuditItem>(
      `WITH history AS (
SELECT 'audit' kind,seq,event_id,action,actor_user_id,summary_zh,detail_json,created_at FROM a_cross_org_audit_events WHERE org=$1 AND workflow_id=$2::uuid
UNION ALL SELECT 'block',seq,event_id,'cross_space_blocked',actor_user_id,summary_zh,jsonb_build_object('entryPoint',entry_point,'reasonCode',reason_code),created_at
FROM a_cross_space_block_events b WHERE org=$1 AND (workflow_id=$2::uuid OR (workflow_id IS NULL AND EXISTS (
SELECT FROM a_cross_org_workflows w CROSS JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'edges') e
 JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'nodes') src ON src->>'nodeId'=e->>'fromNodeId'
 JOIN LATERAL jsonb_array_elements(w.canonical_graph_json->'nodes') dst ON dst->>'nodeId'=e->>'toNodeId'
 WHERE w.id=$2::uuid AND src->>'spaceId'=b.source_space_id AND dst->>'spaceId'=b.target_space_id))))
SELECT h.kind AS "sourceKind",h.seq::float8 AS seq,event_id AS "eventId",action,kind='audit' AS allowed,coalesce(u.name,'系统投递守卫') AS "actorName",
summary_zh AS "summaryZh",detail_json AS detail,
to_char(h.created_at AT TIME ZONE 'UTC',CASE WHEN extract(microseconds FROM h.created_at)::int%1000=0 THEN 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"' ELSE 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"' END) AS "createdAt"
FROM history h LEFT JOIN public."user" u ON u.id=h.actor_user_id
WHERE $3::timestamptz IS NULL OR h.created_at<$3::timestamptz OR (h.created_at=$3::timestamptz AND (kind>$4 OR (kind=$4 AND seq<$5::bigint)))
ORDER BY h.created_at DESC,kind ASC,seq DESC LIMIT $6::int`,
      s.org,
      id,
      ...(key?.data ?? [null, null, null]),
      limit + 1,
    );
    const tail = items[limit - 1];
    return {
      flowId: id,
      items: items.slice(0, limit),
      nextCursor:
        tail && items.length > limit
          ? Buffer.from([tail.createdAt, tail.sourceKind, tail.seq].join("|")).toString("base64url")
          : null,
    };
  });
}
