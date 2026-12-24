import { randomUUID } from "node:crypto";
import { startPrivateWorkflow } from "@rakazo/db";
import type { ProposalContext } from "@rakazo/db/stage-a";
import { drift, EvolutionError, proposalInputs } from "@rakazo/db/stage-a";
import type { Apply, Prepared, Stored } from "./schemas.js";

export async function workflowReview(
  c: ProposalContext,
  row: Stored,
  phase: "preview" | "confirm",
) {
  const p = proposalInputs.workflow.parse(row.payload_json);
  const decision = await startPrivateWorkflow.intent.checkEntry({
    kind: "workflow",
    trigger: p.mode === "create" ? "05" : "08",
    phase,
    org: c.s.orgId,
    space: c.s.spaceId,
    actor: c.s.userId,
    version: row.base_revision,
    orderTx: c.db,
    data: { ...p, id: row.id, diffDigest: row.diff_digest },
  });
  if (
    !decision ||
    decision.status === "exempt" ||
    (phase === "confirm" && decision.status !== "pass")
  )
    throw new EvolutionError(409, "REVIEW_REQUIRED", "请完成同版意图审查后重试。");
  return {
    status: decision.status,
    basisRefs: decision.basis.map((b) => b.id + " · " + b.rev + " · " + b.digest),
    findings: [...decision.findings],
    constraints: decision.constraints.map((x) => x.requirement),
    responsible: decision.status === "conflict" ? (decision.responsible ?? null) : null,
  };
}
export async function prepareWorkflow(c: Apply): Promise<Prepared> {
  const { row, db, team, s, decisionId } = c;
  const p = proposalInputs.workflow.parse(row.payload_json);
  const diff = c.plan.result.diff;
  if (diff.kind !== "workflow") throw drift();
  const workflowId = diff.workflowId ?? randomUUID(),
    edition = diff.afterEdition,
    source = p.routeSource === "default" ? null : p.routeSource;
  const nodes = JSON.stringify(p.nodes);
  const target = (
    await db.query<{ version: number; digest: string }>(
      `SELECT coalesce(max(version),0)+1 AS version,
 encode(sha256(convert_to(jsonb_build_object('name',$1::text,'purpose',$2::text,'enabled',$3::boolean,'route_source',$4::text,'nodes',$5::jsonb)::text,'UTF8')),'hex') AS digest
 FROM torchling_governance.ai_org_internal_workflows WHERE team=$6::uuid`,
      [p.name, p.purpose, p.enabled, source, nodes, team.id],
    )
  ).rows[0]!;
  await workflowReview(c, row, "confirm");
  const review = (
    await db.query<{ id: string; basis_digest: string; preview_digest: string }>(
      `SELECT r.id,r.basis_digest,r.preview_digest FROM torchling_governance.a_intent_review r
 JOIN torchling_governance.a_event e ON e.org=r.org AND e.space_id=r.space_id AND e.actor=r.actor AND e.stream_id=r.subject_id AND e.detail_ref=r.id
 WHERE r.subject_id=$1 AND r.subject_rev=$2 AND r.subject_kind='workflow' AND r.status='pass' AND $3=ANY(r.trigger_ids)
 AND e.kind='review-confirmed' AND e.xmin=pg_current_xact_id()::xid`,
      [row.id, row.base_revision, p.mode === "create" ? "05" : "08"],
    )
  ).rows[0];
  if (!review) throw drift();
  const version = target.version;
  return {
    resultRef: "workflow:" + workflowId,
    rollbackRevision: diff.beforeEdition?.toString() ?? null,
    readback: {
      workflowId,
      edition,
      version,
      inFlightCount: diff.inFlightCount,
      enabled: p.enabled,
      routeSource: p.routeSource,
    },
    review: { ...review, workflowId, edition, version, contentDigest: target.digest },
    async publish() {
      const written = await db.query(
        `INSERT INTO torchling_governance.ai_org_internal_workflows(team,version,workflow_id,edition,name,purpose,enabled,route_source,nodes,author,reason,evolution_decision_id)
 VALUES($1::uuid,$2::int,$3::uuid,$4::int,$5,$6,$7,$8,$9::jsonb,$10,$11,$12::uuid) RETURNING workflow_id`,
        [
          team.id,
          version,
          workflowId,
          edition,
          p.name,
          p.purpose,
          p.enabled,
          source,
          nodes,
          s.userId,
          p.summary,
          decisionId,
        ],
      );
      if (written.rowCount !== 1) throw drift();
      const node = p.nodes.at(-2);
      if (node) {
        const gate = await db.query(
          `INSERT INTO torchling_governance.workflow_human_gates(org,space_id,team,workflow_id,edition,node_id,reviewer_ref)
 VALUES($1,$2,$3::uuid,$4::uuid,$5::int,$6,$7) RETURNING reviewer_ref`,
          [s.orgId, s.spaceId, team.id, workflowId, edition, node.nodeId, s.userId],
        );
        if (gate.rowCount !== 1) throw drift();
      }
    },
  };
}
