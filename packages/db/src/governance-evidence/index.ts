import type {
  EditAttribution,
  EvaluationReceipt,
  EvidenceCitation,
  EvolutionExperience,
  GovernanceStatusTier,
} from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { Pool, PoolClient } from "pg";

type RequestContext = { sessionId: string; actor: { userId: string; spaceId: string } };

function evidenceStore(tx: PoolClient, org: string) {
  return {
    async addCitation(input: EvidenceCitation) {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO torchling_governance.a_governance_evidence_citations
          (org_id,target_kind,target_id,source_sha256,source_version,location_ref,quoted_excerpt)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [
          org,
          input.targetKind,
          input.targetId,
          input.sourceSha256,
          input.sourceVersion,
          input.locationRef,
          input.quotedExcerpt,
        ],
      );
      return rows[0];
    },
    async countDistinctSources(orgId: string, targetKind: string, targetId: string) {
      if (orgId !== org) throw new ClientError("FORBIDDEN", "组织不匹配");
      const { rows } = await tx.query<{ count: number }>(
        `SELECT count(DISTINCT (source_sha256,source_version))::int AS count
         FROM torchling_governance.a_governance_evidence_citations
         WHERE org_id=$1 AND target_kind=$2 AND target_id=$3`,
        [orgId, targetKind, targetId],
      );
      return rows[0]?.count ?? 0;
    },
    async appendReceipt(input: EvaluationReceipt) {
      const { rows } = await tx.query<{
        id: string;
        statusTier: GovernanceStatusTier;
        evaluatorId: string;
        approvedBy: string | null;
      }>(
        `INSERT INTO torchling_governance.a_governance_eval_receipts
          (org_id,run_id,subject_kind,subject_id,artifact_sha256,fixture_sha256,output_sha256,status_tier,supersedes_receipt_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id,status_tier AS "statusTier", evaluator_id AS "evaluatorId", approved_by AS "approvedBy"`,
        [
          org,
          input.runId,
          input.subjectKind,
          input.subjectId,
          input.artifactSha256,
          input.fixtureSha256,
          input.outputSha256,
          input.statusTier,
          input.supersedesReceiptId ?? null,
        ],
      );
      return rows[0];
    },
    async checkReceiptFreshness(receiptId: string, currentArtifactSha256: string) {
      const { rows } = await tx.query<{ stale: boolean; statusTier: GovernanceStatusTier }>(
        `SELECT r.status_tier AS "statusTier", r.artifact_sha256 <> lower($3) OR EXISTS (
           SELECT FROM torchling_governance.a_governance_eval_receipts n
           WHERE n.org_id=r.org_id AND n.supersedes_receipt_id=r.id
         ) AS stale FROM torchling_governance.a_governance_eval_receipts r
         WHERE r.org_id=$1 AND r.id=$2`,
        [org, receiptId, currentArtifactSha256],
      );
      const receipt = rows[0];
      if (!receipt) throw new ClientError("NOT_FOUND", "无可用回执");
      return receipt.stale ? { stale: true, statusTier: null } : receipt;
    },
    async addAttribution(input: EditAttribution) {
      const { rows } = await tx.query<{ id: string; verdict: EditAttribution["verdict"] }>(
        `INSERT INTO torchling_governance.a_evolution_edit_attributions
          (org_id,receipt_id,component_id,change_summary,observation,verdict)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,verdict`,
        [org, input.receiptId, input.componentId, input.change, input.observation, input.verdict],
      );
      return rows[0];
    },
    async addExperience(input: EvolutionExperience) {
      const { rows } = await tx.query<{ id: string; referenceOnly: true }>(
        `INSERT INTO torchling_governance.a_evolution_experience_library
          (org_id,domain,cue,lesson,component_id,evidence_attribution_ids,confidence)
         VALUES ($1,$2,$3,$4,$5,$6::uuid[],$7)
         RETURNING id,reference_only AS "referenceOnly"`,
        [
          org,
          input.domain,
          input.cue,
          input.lesson,
          input.componentId,
          input.evidenceAttributionIds,
          input.confidence,
        ],
      );
      return rows[0];
    },
    async listExperiences(domain: string) {
      const { rows } = await tx.query<EvolutionExperience & { id: string }>(
        `SELECT id,domain,cue,lesson,component_id AS "componentId",
           evidence_attribution_ids AS "evidenceAttributionIds",confidence,reference_only AS "referenceOnly"
         FROM torchling_governance.a_evolution_experience_library
         WHERE org_id=$1 AND domain=$2 ORDER BY recorded_at DESC,id LIMIT 100`,
        [org, domain],
      );
      return rows;
    },
  };
}

export type GovernanceEvidenceStore = ReturnType<typeof evidenceStore>;

export async function withGovernanceEvidence<T>(
  pool: Pool,
  org: string,
  session: RequestContext,
  run: (store: GovernanceEvidenceStore) => Promise<T>,
): Promise<T> {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    await tx.query(
      "SELECT set_config('app.org_id',$1,true),set_config('app.evidence_session_id',$2,true)",
      [org, session.sessionId],
    );
    // Check the live tenant installed by createPool before using the scoped store.
    const { rows } = await tx.query<{ role: string | null }>(
      `SELECT torchling_governance.evidence_org_role() AS role
       WHERE current_setting('app.user_id',true)=$1 AND current_setting('app.space_id',true)=$2
         AND current_setting('app.rls_bypass',true)='off'`,
      [session.actor.userId, session.actor.spaceId],
    );
    const role = rows[0]?.role;
    if (role !== "owner" && role !== "admin")
      throw new ClientError("FORBIDDEN", "无权访问治理证据");
    const result = await run(evidenceStore(tx, org));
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
