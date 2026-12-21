import type { GateReport } from "@rakazo/contracts/external-ai-org";
import { ExternalError } from "@rakazo/contracts/external-ai-org";
import type { PoolClient } from "pg";

type Session = { tx: Pick<PoolClient, "query">; org: string; spaceId: string; userId: string };
export async function decisionSource(ctx: Session, dispatchId: string) {
  const {
    rows: [row],
  } = await ctx.tx.query<{
    source: {
      kind: string;
      botId: string;
      resourceId: string;
      version: string;
      clientId: string;
      summary: string;
      config: unknown;
      callbackBase: string;
      hosts: string[];
    } | null;
  }>("SELECT torchling_governance.external_decision_source($1) AS source", [dispatchId]);
  if (!row?.source) throw new ExternalError(403, "FORBIDDEN");
  return row.source;
}
export async function recordGates(ctx: Session, dispatchId: string, r: GateReport) {
  const { script: s, check: c, simulation: m } = r;
  const {
    rows: [row],
  } = await ctx.tx.query<{ attestationId: string; expiresAt: Date }>(
    `
 INSERT INTO torchling_governance.a_microgrid_gate_attestations
 (org_id,space_id,dispatch_id,station_id,target_resource_id,base_version,script_sha256,script_language,script_body,diff_summary,
 static_check_id,static_pass,static_violations_jsonb,checked_at,sim_id,sim_pass,sim_risk_level,sim_metrics_jsonb,impact_summary,simulated_at,expires_at)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
 least(clock_timestamp(),$14::timestamptz)+interval '15 minutes')
 RETURNING attestation_id AS "attestationId",expires_at AS "expiresAt"`,
    [
      ctx.org,
      ctx.spaceId,
      dispatchId,
      s.stationId,
      s.targetResourceId,
      s.baseVersion,
      c.scriptSha256,
      s.scriptLanguage,
      s.scriptBody,
      s.diffUnified,
      c.checkId,
      c.pass,
      JSON.stringify(c.violations),
      c.checkedAt,
      m?.simId ?? null,
      m?.pass ?? false,
      m?.riskLevel ?? null,
      m?.metrics ?? {},
      m?.impactSummary ?? null,
      m?.simulatedAt ?? null,
    ],
  );
  if (!row) throw new ExternalError(400, "MICROGRID_GATE_INCOMPLETE");
  return row;
}
export async function requireGates(ctx: Session, dispatchId: string, id?: string, sha?: string) {
  if (!id || !sha) throw new ExternalError(400, "MICROGRID_GATE_INCOMPLETE");
  const result = await ctx.tx.query<{
    static_pass: boolean;
    sim_pass: boolean;
    script_sha256: string;
    valid: boolean;
  }>(
    `SELECT static_pass,sim_pass,script_sha256,expires_at>clock_timestamp() AS valid FROM torchling_governance.a_microgrid_gate_attestations
 WHERE org_id=$1 AND space_id=$2 AND dispatch_id=$3 AND attestation_id=$4`,
    [ctx.org, ctx.spaceId, dispatchId, id],
  );
  const gate = result.rows[0];
  if (
    gate?.static_pass !== true ||
    gate.sim_pass !== true ||
    gate.script_sha256 !== sha ||
    gate.valid !== true
  )
    throw new ExternalError(400, "MICROGRID_GATE_INCOMPLETE");
}
export const writebackProjection = `CASE WHEN wb.decision_id IS NOT NULL THEN jsonb_build_object(
 'decisionKind',wb.decision_kind,'resourceId',wb.resource_id,'ifMatchVersion',wb.if_match_version,
 'requiresConfirmIdentity',wb.requires_confirm_identity,'requiresDisclaimerAck',wb.requires_disclaimer_ack,
 'disclaimerText',wb.disclaimer_text,'writebackStatus',wb.writeback_status,'conflictNotice',wb.conflict_notice,
 'gate',wb.gate_snapshot) END`;
export async function saveExternalAnswer(
  ctx: Session,
  id: string,
  approve: boolean,
  ack: boolean,
  proof?: { nonce: string; hash: string },
) {
  const result = await ctx.tx.query(
    `UPDATE torchling_governance.a_decision_external_writebacks
 SET writeback_status=$4,disclaimer_acknowledged=$5,rollback_nonce=$6,rollback_token_hash=$7
 WHERE org_id=$1 AND space_id=$2 AND decision_id=$3 AND writeback_status='pending_decision'`,
    [
      ctx.org,
      ctx.spaceId,
      id,
      approve ? "queued" : "rejected",
      ack,
      proof?.nonce ?? null,
      proof?.hash ?? null,
    ],
  );
  if (result.rowCount !== 1) throw new ExternalError(403, "FORBIDDEN");
}
