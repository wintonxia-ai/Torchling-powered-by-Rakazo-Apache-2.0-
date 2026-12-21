import type { IntentReviewDecision, Ref } from "@rakazo/contracts/stage-a";
import {
  DigestSchema,
  IntentReviewDecisionSchema,
  RefSchema,
  TriggerSchema,
} from "@rakazo/contracts/stage-a";
import { ClientError } from "@rakazo/core";
import type { PoolClient } from "pg";

type ReviewRecord = {
  org: string;
  space: string;
  actor: string;
  kind: string;
  basisDigest: string;
  previewDigest: string;
  findings?: Ref;
  constraints?: Ref;
  decision: Ref;
};
export async function persistReview(
  tx: Pick<PoolClient, "query">,
  row: ReviewRecord,
  input: IntentReviewDecision,
) {
  const d = IntentReviewDecisionSchema.parse(input);
  if (d.status === "exempt" && !d.reusedFrom) return;
  if (d.status !== "exempt") {
    RefSchema.parse(row.findings);
    RefSchema.parse(row.constraints);
  }
  const values = [
    row.org,
    row.space,
    row.actor,
    row.kind,
    d.subject.id,
    d.subject.rev,
    DigestSchema.parse(row.basisDigest),
    d.deltaDigest,
  ];
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [JSON.stringify(values)]);
  const prior = (
    await tx.query<{ id: string; preview_digest: string; trigger_ids: string[]; status: string }>(
      "SELECT id,preview_digest,trigger_ids,status FROM torchling_governance.a_intent_review WHERE org=$1 AND space_id=$2 AND actor=$3 AND subject_kind=$4 AND subject_id=$5 AND subject_rev=$6 AND basis_digest=$7 AND delta_digest=$8 FOR UPDATE",
      values,
    )
  ).rows[0];
  if (prior) {
    if (prior.preview_digest !== row.previewDigest || prior.status !== d.status)
      throw new ClientError("CONFLICT", "预览已变化，请重新审查");
    const reasons = [
      ...new Set([...prior.trigger_ids.map((x) => TriggerSchema.parse(x)), ...d.reasons]),
    ].sort();
    if (reasons.length > prior.trigger_ids.length)
      await tx.query("UPDATE torchling_governance.a_intent_review SET trigger_ids=$1 WHERE id=$2", [
        reasons,
        prior.id,
      ]);
    return prior.id;
  }
  const decision = RefSchema.parse(row.decision);
  await tx.query(
    "INSERT INTO torchling_governance.a_intent_review(org,space_id,actor,subject_kind,subject_id,subject_rev,basis_digest,delta_digest,id,parent_ref,trigger_ids,findings_ref,status,constraints_ref,decision_ref,preview_digest) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)",
    [
      ...values,
      decision.digest,
      d.parent ?? null,
      d.reasons,
      row.findings ?? null,
      d.status,
      row.constraints ?? null,
      decision,
      DigestSchema.parse(row.previewDigest),
    ],
  );
  return decision.digest;
}
