import type { CrossCommand, CrossGraph, CrossPayload, CrossView } from "@rakazo/contracts/stage-a";
import { canonicalCrossGraph, crossLayout } from "@rakazo/contracts/stage-a";
import type { Prisma } from "../../database/client.js";
import type { Dispatch } from "./graph.js";
import {
  fingerprint,
  forbidden,
  nodeAt,
  revoked,
  sorted,
  stale,
  validateGraph,
  WorkflowFailure,
} from "./graph.js";

export type ActorScope = { org: string; userId: string; spaceId: string };
export type Space = CrossView["spaces"][number] & { member: boolean; owners: string[] };
export type Flow = {
  id: string;
  name: string;
  description: string;
  status: CrossView["flows"][number]["status"];
  auth_version: number;
  graph_digest: string;
  involved_space_ids: string[];
  layout_revision: number;
  canonical_graph_json: CrossGraph;
  layout_json: Record<string, { x: number; y: number }>;
  peer_expires_at: Date | null;
  updated_at: Date;
};
export type Run = {
  id: string;
  workflow_id: string;
  title: string;
  state: string;
  pause_reason: string | null;
  starter_user_id: string;
  starter_space_id: string;
  start_node_id: string;
  started_by: string;
  created_at: Date;
  effective_auth_version: number;
  effective_graph_digest: string;
  graph_snapshot: CrossGraph;
  active_node_ids: string[];
  completed_node_ids: string[];
  revision: number;
  artifact_status: string;
};
export type Delivery = Dispatch & {
  id: string;
  run_id: string;
  from_node_id: string;
  to_node_id: string;
  target_space_id: string;
  source_space_id: string;
  actor_user_id: string;
  idempotency_key: string;
  delivered_payload_json: CrossPayload | null;
  artifact_version: number | null;
  artifact_hash: string | null;
  graph_digest: string;
};
export type Consent = {
  space_id: string;
  signer_name: string;
  signer_authority: string;
  decision: string;
  signed_at: Date;
  valid: boolean;
  signer_user_id: string;
};
export class Session {
  constructor(
    readonly tx: Prisma.TransactionClient,
    readonly actor: ActorScope,
  ) {}
  get org() {
    return this.actor.org;
  }
  get uid() {
    return this.actor.userId;
  }
  // Statements are constants. Values, including graph JSON and identifiers, are always bound separately.
  query<T>(sql: string, ...args: unknown[]) {
    return this.tx.$queryRawUnsafe<T[]>(sql, ...args);
  }
  exec(sql: string, ...args: unknown[]) {
    return this.tx.$executeRawUnsafe(sql, ...args);
  }
  async init(flowId?: string) {
    await this.exec("SET LOCAL lock_timeout='4s'");
    await this.exec("SET LOCAL search_path=pg_catalog,torchling_governance,public");
    await this.query(
      "SELECT set_config('app.org_id',$1,true),set_config('app.user_id',$2,true),set_config('app.space_id',$3,true),set_config('app.rls_bypass','off',true)",
      this.org,
      this.uid,
      this.actor.spaceId,
    );
    if (flowId) await this.lock(`flow:${this.org}:${flowId}`);
  }
  async lock(key: string) {
    await this.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text", `cwf:${key}`);
  }
  async pairs(...graphs: CrossGraph[]) {
    const keys = graphs.flatMap((g) =>
      g.edges.map(
        (e) =>
          "pair:" +
          this.org +
          ":" +
          nodeAt(g, e.fromNodeId).spaceId +
          "->" +
          nodeAt(g, e.toNodeId).spaceId,
      ),
    );
    for (const key of sorted(keys)) await this.lock(key);
  }
  async flows(id?: string) {
    const rows = await this.query<Flow>(
      `SELECT w.*,l.layout_json,l.layout_revision FROM a_cross_org_workflows w
 JOIN a_cross_org_workflow_layouts l ON l.org=w.org AND l.workflow_id=w.id
 WHERE w.org=$1 AND ($2::uuid IS NULL OR w.id=$2::uuid) ORDER BY w.updated_at DESC,w.id`,
      this.org,
      id ?? null,
    );
    return rows.map((w) => ({
      ...w,
      canonical_graph_json: canonicalCrossGraph.parse(w.canonical_graph_json),
      layout_json: crossLayout.parse(w.layout_json),
    }));
  }
  async flow(id: string) {
    return (await this.flows(id))[0] ?? forbidden();
  }
  async consents(w: Flow) {
    return this.query<Consent>(
      `SELECT c.space_id,c.signer_authority,c.signer_user_id,c.decision,c.signed_at,u.name AS signer_name,
 (c.decision='approved' AND u."deactivatedAt" IS NULL AND m.role IN ('owner','admin','member') AND
 CASE WHEN c.signer_authority='enterprise_admin' THEN m.role IN ('owner','admin')
 WHEN c.signer_authority='legacy_import' THEN w.status='active'
 WHEN ao.id IS NOT NULL THEN ao.owner_id=c.signer_user_id ELSE sm.role='owner' END) AS valid
 FROM a_cross_org_space_consents c JOIN a_cross_org_workflows w ON w.id=c.workflow_id AND c.org=w.org
 LEFT JOIN public."user" u ON u.id=c.signer_user_id LEFT JOIN public.member m ON m."userId"=u.id AND m."organizationId"=c.org
 LEFT JOIN ai_organizations ao ON ao.org=c.org AND ao.space_id=c.space_id
 LEFT JOIN public.space_members sm ON sm."organizationId"=c.org AND sm."spaceId"=c.space_id AND sm."userId"=u.id
 WHERE c.org=$1 AND c.workflow_id=$2::uuid AND c.auth_version=w.auth_version AND c.graph_digest=w.graph_digest
 AND c.canonical_graph_json=w.canonical_graph_json AND c.involved_space_ids=w.involved_space_ids ORDER BY c.signed_at,c.space_id`,
      this.org,
      w.id,
    );
  }
  audit(flow: string, action: string, msg: string, run?: string, detail: object = {}) {
    return this.exec(
      `INSERT INTO a_cross_org_audit_events(event_id,org,workflow_id,run_id,actor_user_id,action,summary_zh,detail_json)
 VALUES(gen_random_uuid(),$1,$2::uuid,$3::uuid,$4,$5,$6,$7::jsonb)`,
      this.org,
      flow,
      run ?? null,
      this.uid,
      action,
      msg,
      JSON.stringify(detail),
    );
  }
  async runs(flow: string, id?: string) {
    const rows = await this.query<Run>(
      `SELECT r.*,u.name AS started_by FROM a_cross_org_workflow_runs r LEFT JOIN public."user" u ON u.id=r.starter_user_id
 WHERE r.org=$1 AND r.workflow_id=$2::uuid AND ($3::uuid IS NULL OR r.id=$3::uuid) ORDER BY r.id`,
      this.org,
      flow,
      id ?? null,
    );
    return rows.map((r) => ({ ...r, graph_snapshot: canonicalCrossGraph.parse(r.graph_snapshot) }));
  }
  deliveries(run: string) {
    return this.query<Delivery>(
      `SELECT d.*,p.delivered_payload_json,p.artifact_version,p.artifact_hash FROM a_cross_org_run_deliveries d
 LEFT JOIN a_cross_org_run_delivery_payloads p ON p.org=d.org AND p.delivery_id=d.id
 WHERE d.org=$1 AND d.run_id=$2::uuid ORDER BY d.created_at,d.id`,
      this.org,
      run,
    );
  }
  async space(id: string) {
    await this.query("SELECT set_config('app.space_id',$1,true)", id);
  }
}

export type Access = {
  admin: boolean;
  spaces: Space[];
  owns: (id: string) => boolean;
  member: (id: string) => boolean;
  visible: (id: string) => boolean;
  manage: (w: Flow) => boolean;
};
const allowedSpace = `sp."organizationId"=$1 AND sp."pausedAt" IS NULL AND sp."deletingAt" IS NULL
 AND NOT EXISTS (SELECT 1 FROM torchling_governance.personal_workspaces pw WHERE pw.org=$1 AND pw.space=sp.id)
 AND NOT EXISTS (SELECT 1 FROM torchling_governance.public_bot_resource_spaces pbrs WHERE pbrs.org=$1 AND pbrs.space=sp.id)`;
// personal_home and own_organization can hide rows even from tenant admins.
// Only positive shared/project provenance can classify a space without a visible AI row.
const sharedOrProject = `(EXISTS (SELECT 1 FROM torchling_governance.company_workspaces cw WHERE cw.org=$1 AND cw.shared=sp.id)
 OR EXISTS (SELECT 1 FROM torchling_governance.workspace_requests wr
 WHERE wr.org=$1 AND wr.kind='project' AND wr.state='approved' AND wr.result_id=sp.id))`;

export async function access(s: Session): Promise<Access> {
  const [actor] = await s.query<{ admin: boolean }>(
    `SELECT m.role IN ('admin','owner') AS admin FROM public.member m
 JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE m."organizationId"=$1 AND m."userId"=$2 AND m.role IN ('member','admin','owner')`,
    s.org,
    s.uid,
  );
  if (!actor) return forbidden();
  const { admin } = actor;
  const rows = await s.query<Space & { leader: string | null }>(
    `SELECT sp.id AS "spaceId",coalesce(ao.name,sp.name) AS name,ao.leader,
 CASE WHEN ao.id IS NULL THEN 'space' ELSE 'ai_org' END AS "spaceKind",
 coalesce('ai/'||ao.id::text,'space/'||sp.id) AS "partyKey",o.ids AS owners,o.ids[1] AS "ownerId",o.names[1] AS "ownerName",$2=ANY(o.ids) AS "ownedByMe",
 sm."userId" IS NOT NULL AS member
 FROM public.spaces sp LEFT JOIN torchling_governance.ai_organizations ao ON ao.org=sp."organizationId" AND ao.space_id=sp.id
 LEFT JOIN public.space_members sm ON sm."spaceId"=sp.id AND sm."userId"=$2 AND sm."organizationId"=$1
 CROSS JOIN LATERAL (SELECT array_agg(u.id ORDER BY u.id) ids,array_agg(u.name ORDER BY u.id) names FROM public.member m JOIN public."user" u ON u.id=m."userId" AND u."deactivatedAt" IS NULL
 WHERE m."organizationId"=$1 AND m.role IN ('owner','admin','member') AND
 (ao.owner_id=u.id OR (ao.id IS NULL AND EXISTS(SELECT FROM public.space_members owner WHERE owner."organizationId"=$1 AND owner."spaceId"=sp.id AND owner."userId"=u.id AND owner.role='owner')))) o
 WHERE ${allowedSpace} AND o.ids IS NOT NULL
 AND ((ao.id IS NOT NULL AND (ao.owner_id=$2 OR sm."userId" IS NOT NULL))
 OR (ao.id IS NULL AND ${sharedOrProject} AND (sm."userId" IS NOT NULL OR $3::boolean))) ORDER BY sp.id`,
    s.org,
    s.uid,
    admin,
  );
  const spaces = rows.filter((p) => p.ownedByMe || p.member || (admin && p.spaceKind === "space"));
  for (const sp of spaces) {
    await s.space(sp.spaceId);
    sp.assignees = await s.query<Space["assignees"][number]>(
      `SELECT 'bot' AS kind,b.id,b.name,coalesce(b.id=$2,false) AS "isLeader" FROM public.bots b WHERE b."spaceId"=$1 AND b."archivedAt" IS NULL
 UNION ALL SELECT 'user',u.id,u.name,false FROM public.space_members sm JOIN public."user" u ON u.id=sm."userId" AND u."deactivatedAt" IS NULL JOIN public.member m ON m."organizationId"=sm."organizationId" AND m."userId"=u.id WHERE sm."spaceId"=$1 AND sm."organizationId"=$3 ORDER BY 4 DESC,2`,
      sp.spaceId,
      sp.leader,
      s.org,
    );
  }
  await s.space(s.actor.spaceId);
  const owns = (id: string) => spaces.some((p) => p.spaceId === id && p.ownedByMe);
  const visible = (id: string) => spaces.some((p) => p.spaceId === id);
  return {
    admin,
    spaces,
    owns,
    visible,
    member: (id) => spaces.some((p) => p.spaceId === id && p.member),
    manage: (w) => (admin || w.involved_space_ids.some(owns)) && visibleFlow(w, visible),
  };
}
export function visibleFlow(w: Flow, visible: Access["visible"]) {
  return (
    w.involved_space_ids.every(visible) &&
    w.canonical_graph_json.nodes.every((n) => visible(n.spaceId))
  );
}
export function forbiddenSpace(): never {
  throw new WorkflowFailure(
    403,
    "FORBIDDEN_WORKFLOW_SPACE",
    "所选空间不可用于跨组织工作流编排或无访问权限",
  );
}
export function liveGraph(a: Access, g: CrossGraph) {
  return g.nodes.every((n) =>
    a.spaces.some(
      (p) =>
        p.spaceId === n.spaceId &&
        p.spaceKind === n.spaceKind &&
        p.partyKey === n.partyKey &&
        (!n.assigneeBotId ||
          p.assignees.some((x) => x.kind === "bot" && x.id === n.assigneeBotId)) &&
        (!n.assigneeUserId ||
          p.assignees.some((x) => x.kind === "user" && x.id === n.assigneeUserId)),
    ),
  );
}
// A persisted graph may authorize a masked handoff, never a directory lookup.
// Native AI membership binds the stored party to its actual space even when
// own_organization hides the remote AI row. Linked bots cannot prove this.
export async function liveWorkflow(s: Session, w: Flow, a: Access) {
  const g = w.canonical_graph_json;
  if (visibleFlow(w, a.visible)) return liveGraph(a, g);
  const peer = w.status === "pending_peer" && w.involved_space_ids.some(a.owns);
  if (!peer && (a.admin || w.status !== "active" || !w.involved_space_ids.some(a.member)))
    return false;
  const ids = sorted(g.nodes.map((n) => n.spaceId));
  if (
    ids.length !== w.involved_space_ids.length ||
    !ids.every((id) => w.involved_space_ids.includes(id)) ||
    fingerprint(g) !== w.graph_digest
  )
    return false;
  if (!liveGraph(a, { ...g, nodes: g.nodes.filter((n) => a.visible(n.spaceId)) })) return false;
  const receipts = peer ? await s.consents(w) : [];
  try {
    for (const n of g.nodes) {
      if (a.visible(n.spaceId)) continue;
      const signer = receipts.find((r) => r.space_id === n.spaceId && r.valid)?.signer_user_id;
      if (peer && n.spaceKind === "ai_org" && !signer) return false;
      await s.space(n.spaceId);
      const [valid] = await s.query(
        `SELECT 1 FROM public.spaces sp WHERE sp.id=$2 AND ${allowedSpace}
 AND (($5='space' AND $6='space/'||sp.id AND ${sharedOrProject})
 OR ($5='ai_org' AND EXISTS (
   SELECT 1 FROM torchling_governance.ai_org_members am JOIN public.bots b ON b.id=am.bot
   JOIN public.space_members owner ON owner."organizationId"=$1 AND owner."spaceId"=sp.id
     AND owner."userId"=b."userId" AND owner.role='owner'
   WHERE am.link_space_id IS NULL AND 'ai/'||am.ai_org::text=$6 AND b."spaceId"=sp.id
     AND b."archivedAt" IS NULL AND ($7::text IS NULL OR owner."userId"=$7))))
 AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM public.bots b WHERE b."spaceId"=sp.id AND b.id=$3 AND b."archivedAt" IS NULL))
 AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM public.space_members sm JOIN public."user" u ON u.id=sm."userId"
 JOIN public.member m ON m."organizationId"=sm."organizationId" AND m."userId"=u.id
 WHERE sm."organizationId"=$1 AND sm."spaceId"=sp.id AND sm."userId"=$4 AND u."deactivatedAt" IS NULL))`,
        s.org,
        n.spaceId,
        n.assigneeBotId,
        n.assigneeUserId,
        n.spaceKind,
        n.partyKey,
        signer ?? null,
      );
      if (!valid) return false;
    }
    return true;
  } finally {
    await s.space(s.actor.spaceId);
  }
}
export async function assertLive(s: Session, w: Flow, a: Access) {
  if (
    w.status !== "active" ||
    !(await liveWorkflow(s, w, a)) ||
    !w.canonical_graph_json.edges.length
  )
    revoked();
  const grants = await s.query<{ edge_id: string }>(
    `SELECT edge_id FROM a_cross_space_edge_grants WHERE org=$1 AND workflow_id=$2::uuid AND workflow_auth_version=$3::int AND graph_digest=$4`,
    s.org,
    w.id,
    w.auth_version,
    w.graph_digest,
  );
  if (w.canonical_graph_json.edges.some((e) => !grants.some((g) => e.edgeId === g.edge_id)))
    revoked();
}
async function suspend(s: Session, w: Flow, disconnect: boolean) {
  const args = [s.org, w.id];
  const grants = await s.query(
    "SELECT id FROM a_cross_space_edge_grants WHERE org=$1 AND workflow_id=$2::uuid",
    ...args,
  );
  const runs = await s.query<{ id: string }>(
    `SELECT id FROM a_cross_org_workflow_runs WHERE org=$1 AND workflow_id=$2::uuid AND state IN ('running','waiting_review') ORDER BY id FOR UPDATE`,
    ...args,
  );
  const pending = await s.query(
    `SELECT id FROM a_cross_org_run_deliveries WHERE org=$1 AND workflow_id=$2::uuid AND delivery_state='pending_review' ORDER BY id FOR UPDATE`,
    ...args,
  );
  if (
    (await s.exec(
      "DELETE FROM a_cross_space_edge_grants WHERE org=$1 AND workflow_id=$2::uuid",
      ...args,
    )) !== grants.length
  )
    stale();
  if (
    (await s.exec(
      `UPDATE a_cross_org_workflow_runs SET state='paused_by_revoke',revision=revision+1,pause_reason=$3,updated_at=now() WHERE org=$1 AND workflow_id=$2::uuid AND state IN ('running','waiting_review')`,
      ...args,
      disconnect ? "edge_disconnected" : "workflow_paused",
    )) !== runs.length
  )
    stale();
  if (
    (await s.exec(
      `UPDATE a_cross_org_run_deliveries SET delivery_state='paused_by_revoke',updated_at=now() WHERE org=$1 AND workflow_id=$2::uuid AND delivery_state='pending_review'`,
      ...args,
    )) !== pending.length
  )
    stale();
  if (runs.length) {
    const ids = runs.map((r) => r.id);
    try {
      for (const sid of w.involved_space_ids) {
        await s.space(sid);
        await s.exec(
          `UPDATE a_w5_work_decisions SET status='canceled',version=version+1,updated_at=clock_timestamp()
            WHERE org_id=$1 AND space_id=$2 AND workflow_run_id=ANY($3::uuid[]) AND status='open'`,
          s.org,
          sid,
          ids,
        );
      }
    } finally {
      await s.space(s.actor.spaceId);
    }
  }
  for (const r of runs) await s.audit(w.id, "run_paused_by_revoke", "流程已暂停", r.id);
  if (grants.length)
    await s.audit(w.id, "edge_revoked", "已撤回跨空间授权", undefined, {
      revokedEdgeCount: grants.length,
    });
  return {
    pausedRunIds: runs.map((r) => r.id),
    pausedRunCount: runs.length,
    revoked: grants.length,
  };
}
type Design = Exclude<CrossCommand, { runId: string } | { action: "start" }>;
export async function design(s: Session, id: string, c: Design) {
  const input = "graph" in c ? validateGraph(c.graph) : null;
  const old = c.action === "create" ? null : await s.flow(id);
  if (c.action !== "save_layout")
    await s.pairs(...[old?.canonical_graph_json, input?.graph].filter((v): v is CrossGraph => !!v));
  if (old) {
    const locks =
      c.action === "save_layout"
        ? await s.query(
            "SELECT workflow_id FROM a_cross_org_workflow_layouts WHERE org=$1 AND workflow_id=$2::uuid FOR UPDATE",
            s.org,
            id,
          )
        : await s.query(
            "SELECT id FROM a_cross_org_workflows WHERE org=$1 AND id=$2::uuid FOR UPDATE",
            s.org,
            id,
          );
    if (!locks.length) forbidden();
  }
  const w = old ? await s.flow(id) : null;
  const a = await access(s);
  if (w && "spaceIds" in c) {
    if (!c.spaceIds.every((sid) => w.involved_space_ids.includes(sid) && a.owns(sid))) forbidden();
    if (!visibleFlow(w, a.visible) && w.status !== "pending_peer") forbiddenSpace();
  } else {
    if ((w && !visibleFlow(w, a.visible)) || (input && !input.spaces.every(a.visible)))
      forbiddenSpace();
    if (w && !a.manage(w)) forbidden();
  }
  if (
    w &&
    "authVersion" in c &&
    (w.auth_version !== c.authVersion ||
      ("graphDigest" in c && c.graphDigest && w.graph_digest !== c.graphDigest) ||
      ("layoutRevision" in c && c.layoutRevision && c.layoutRevision !== w.layout_revision))
  )
    stale();
  if (w?.status === "archived") stale();
  if (input && (!liveGraph(a, input.graph) || (!a.admin && !input.spaces.some(a.owns))))
    forbidden();
  const base = {
    status: 200 as const,
    flowId: id,
    authVersion: w?.auth_version ?? 1,
    layoutRevision: w?.layout_revision ?? 1,
    activeGrantCount: 0,
  };
  if (c.action === "save_layout" && w) {
    const ids = Object.keys(c.layout);
    if (
      ids.length !== w.canonical_graph_json.nodes.length ||
      ids.some((n) => !w.canonical_graph_json.nodes.some((x) => x.nodeId === n))
    )
      stale();
    await layout(s, id, c.layout);
    await s.audit(id, "flow_layout_saved", "已保存流程布局");
    return {
      ...base,
      layoutRevision: w.layout_revision + 1,
      workflowStatus: w.status,
      activeGrantCount: w.status === "active" ? w.canonical_graph_json.edges.length : 0,
      message: "布局已保存",
    };
  }
  if (w && ["pause", "archive", "disconnect_and_pause"].includes(c.action)) {
    const disconnect = c.action === "disconnect_and_pause";
    const graph = w.canonical_graph_json;
    if (disconnect && (graph.edges.length !== 1 || graph.edges[0]?.edgeId !== c.edgeId)) stale();
    const { revoked, ...paused } = await suspend(s, w, disconnect);
    const status = c.action === "archive" ? "archived" : "paused";
    const next = disconnect ? { ...graph, edges: [] } : graph;
    const version = w.auth_version + Number(disconnect);
    await s.exec(
      `UPDATE a_cross_org_workflows SET status=$3,updated_by=$4,paused_at=now(),updated_at=now(),auth_version=$5::int,canonical_graph_json=$6::jsonb,graph_digest=$7 WHERE org=$1 AND id=$2::uuid`,
      s.org,
      id,
      status,
      s.uid,
      version,
      JSON.stringify(next),
      fingerprint(next),
    );
    const message = disconnect
      ? `已断开最后一条跨组织连线并自动停用流程，授权已立即收回，${paused.pausedRunCount} 项在途任务已安全暂停`
      : `流程已${status === "paused" ? "暂停" : "归档"}，${revoked} 条跨空间协作授权已立即收回，${paused.pausedRunCount} 项在途任务已安全暂停`;
    await s.audit(id, status === "paused" ? "flow_paused" : "flow_archived", message, undefined, {
      revokedEdgeCount: revoked,
      pausedRunCount: paused.pausedRunCount,
      authVersion: version,
      graphDigest: fingerprint(next),
    });
    return {
      ...base,
      ...paused,
      workflowStatus: status,
      authVersion: version,
      message,
      ...(disconnect ? { removedEdgeIds: [c.edgeId] } : {}),
    };
  }
  if (input && "graph" in c) {
    if (w) await suspend(s, w, false);
    const args = [
      s.org,
      id,
      s.uid,
      c.name,
      c.description,
      JSON.stringify(input.graph),
      input.digest,
      input.spaces,
    ];
    if (w) {
      await s.exec(
        `UPDATE a_cross_org_workflows SET updated_by=$3,name=$4,description=$5,canonical_graph_json=$6::jsonb,graph_digest=$7,involved_space_ids=$8::text[],status='draft',auth_version=auth_version+1,peer_expires_at=NULL,updated_at=now() WHERE org=$1 AND id=$2::uuid`,
        ...args,
      );
      await layout(s, id, input.layout);
    } else {
      await s.exec(
        `INSERT INTO a_cross_org_workflows(org,id,created_by,updated_by,name,description,canonical_graph_json,graph_digest,involved_space_ids) VALUES($1,$2::uuid,$3,$3,$4,$5,$6::jsonb,$7,$8::text[])`,
        ...args,
      );
      await s.exec(
        "INSERT INTO a_cross_org_workflow_layouts(workflow_id,org,layout_json,updated_by) VALUES($1::uuid,$2,$3::jsonb,$4)",
        id,
        s.org,
        JSON.stringify(input.layout),
        s.uid,
      );
    }
    await s.audit(id, w ? "flow_updated" : "flow_created", w ? "流程已修改" : "流程已创建");
    if (!c.publishImmediately)
      return {
        ...base,
        workflowStatus: "draft",
        authVersion: base.authVersion + Number(!!w),
        layoutRevision: base.layoutRevision + Number(!!w),
        graphDigest: input.digest,
        message: "草稿已保存",
      };
  }
  return sign(s, a, await s.flow(id), c);
}
async function layout(s: Session, id: string, data: object) {
  if (
    (await s.exec(
      "UPDATE a_cross_org_workflow_layouts SET layout_revision=layout_revision+1,layout_json=$3::jsonb,updated_by=$4,updated_at=now() WHERE org=$1 AND workflow_id=$2::uuid",
      s.org,
      id,
      JSON.stringify(data),
      s.uid,
    )) !== 1
  )
    forbidden();
}
async function sign(s: Session, a: Access, w: Flow, c: Design) {
  const { id, canonical_graph_json: g, involved_space_ids: spaces } = w;
  const peer = "spaceIds" in c;
  if (!g.edges.length) revoked();
  if (peer && !visibleFlow(w, a.visible)) {
    if (w.status !== "pending_peer" || !(await liveWorkflow(s, w, a))) forbiddenSpace();
  } else if (!liveGraph(a, g)) revoked();
  const reject = c.action === "reject_peer";
  const requests = peer ? sorted(c.spaceIds) : spaces.filter((sid) => a.admin || a.owns(sid));
  if (requests.some((sid) => !spaces.includes(sid) || ((peer || !a.admin) && !a.owns(sid))))
    forbidden();
  let receipts = await s.consents(w);
  const expired = w.peer_expires_at && w.peer_expires_at.getTime() <= Date.now();
  const reset = expired || receipts.some((r) => !r.valid);
  const existing = (sid: string) => receipts.find((r) => r.space_id === sid);
  const duplicate =
    peer &&
    requests.every(
      (sid) =>
        existing(sid)?.signer_user_id === s.uid &&
        existing(sid)?.decision === (reject ? "rejected" : "approved"),
    );
  if (peer && !duplicate && (w.status !== "pending_peer" || reset || requests.some(existing)))
    stale();
  if (w.status === "active" && !duplicate) stale();
  if (duplicate && (reject ? w.status !== "draft" : !["pending_peer", "active"].includes(w.status)))
    stale();
  if (duplicate && w.status === "pending_peer" && reset) stale();
  if ((!peer && w.status !== "pending_peer") || (!peer && reset)) {
    await s.exec(
      `UPDATE a_cross_org_workflows SET status='pending_peer',auth_version=auth_version+$3::int,peer_expires_at=now()+interval '7 days',updated_by=$4,updated_at=now() WHERE org=$1 AND id=$2::uuid`,
      s.org,
      id,
      reset ? 1 : 0,
      s.uid,
    );
    w = await s.flow(id);
    if (reset) receipts = [];
  }
  if (!duplicate)
    for (const sid of requests.filter((k) => !existing(k))) {
      await s.exec(
        `INSERT INTO a_cross_org_space_consents(id,org,workflow_id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,space_id,decision,signer_user_id,signer_authority,reason,current_space_ids)
 SELECT gen_random_uuid(),org,id,auth_version,graph_digest,canonical_graph_json,involved_space_ids,$3,$4,$5,$6,$7,involved_space_ids FROM a_cross_org_workflows WHERE org=$1 AND id=$2::uuid`,
        s.org,
        id,
        sid,
        reject ? "rejected" : "approved",
        s.uid,
        a.admin && !peer ? "enterprise_admin" : "space_owner",
        reject ? c.reason : "",
      );
      if (peer)
        await s.audit(
          id,
          reject ? "peer_rejected" : "peer_approved",
          reject ? "已退回草稿" : "已确认参与流程",
        );
    }
  const base = {
    status: 200 as const,
    flowId: id,
    authVersion: w.auth_version,
    layoutRevision: w.layout_revision,
    activeGrantCount: 0,
  };
  if (reject) {
    if (!duplicate)
      await s.exec(
        "UPDATE a_cross_org_workflows SET status='draft',updated_by=$3,updated_at=now() WHERE org=$1 AND id=$2::uuid",
        s.org,
        id,
        s.uid,
      );
    return {
      ...base,
      workflowStatus: "draft",
      message: "已退回草稿，本版确认已作废且未生效任何跨空间授权",
    };
  }
  receipts = await s.consents(w);
  if (receipts.some((r) => !r.valid)) stale();
  const pendingSpaceIds = spaces.filter((k) => !existing(k));
  const response = {
    ...base,
    pendingSpaceIds: pendingSpaceIds.filter(a.visible),
    graphDigest: w.graph_digest,
  };
  if (pendingSpaceIds.length) {
    const names = a.spaces
      .filter((sp) => pendingSpaceIds.includes(sp.spaceId))
      .map((sp) => sp.name)
      .join("、");
    if (!duplicate) await s.audit(id, "flow_submitted_peer", "流程已提交，等待确认");
    return {
      ...response,
      workflowStatus: "pending_peer",
      peerExpiresAt: w.peer_expires_at?.toISOString(),
      message: `流程已提交，待「${names}」负责人一键确认后自动启用并生效跨空间授权`,
    };
  }
  if (!duplicate) {
    if (
      (await s.exec(
        `UPDATE a_cross_org_workflows SET status='active',updated_by=$3,enabled_by=$3,enabled_at=now(),updated_at=now(),paused_at=NULL WHERE org=$1 AND id=$2::uuid`,
        s.org,
        id,
        s.uid,
      )) !== 1
    )
      stale();
    for (const e of g.edges)
      await s.exec(
        `INSERT INTO a_cross_space_edge_grants(id,org,workflow_id,workflow_auth_version,graph_digest,edge_id,source_space_id,target_space_id,allowed_fields,require_review,contract_text,authorized_by)
 VALUES(gen_random_uuid(),$1,$2::uuid,$3::int,$4,$5,$6,$7,$8::text[],$9,$10,$11)`,
        s.org,
        id,
        w.auth_version,
        w.graph_digest,
        e.edgeId,
        nodeAt(g, e.fromNodeId).spaceId,
        nodeAt(g, e.toNodeId).spaceId,
        e.allowedFields,
        e.requireReview,
        e.contract,
        s.uid,
      );
    await s.audit(id, "edge_granted", "跨空间协作连线已授权", undefined, {
      edgeCount: g.edges.length,
    });
    await s.audit(id, c.action === "resume" ? "flow_resumed" : "flow_enabled", "流程已启用");
  }
  return {
    ...response,
    workflowStatus: "active",
    activeGrantCount: g.edges.length,
    message: `已确认启用流程，对应 ${g.edges.length} 条跨空间协作连线授权已生效`,
  };
}
