import { drift } from "@rakazo/db/stage-a";
import type { ProposalApply as Apply, Prepared } from "./schemas.js";
export async function prepareCharter({ db, s, row, plan }: Apply): Promise<Prepared> {
  const d = plan.result.diff;
  if (
    d.kind !== "org_charter" ||
    d.teamId !== row.ai_org_id ||
    String(d.beforeRevision) !== row.base_revision
  )
    throw drift();
  const { teamId, teamName, beforeRevision, afterRevision, afterDigest: charterDigest } = d;
  return {
    resultRef: "ai_org_charter:" + teamId + ":r" + afterRevision,
    rollbackRevision: row.base_revision,
    charterDigest,
    readback: { teamId, teamName, beforeRevision, afterRevision, charterDigest },
    rollbackSnapshot: { teamId, revision: beforeRevision, charter: d.beforeCharter },
    async publish(eventId) {
      const updated = await db.query(
        `UPDATE torchling_governance.${d.isDefault ? "confirmed_default_charters" : "ai_organizations"} SET charter=$1,revision=revision+1
 WHERE id=$2::uuid AND owner_id=$3 AND org=$4 AND revision=$5::int AND encode(sha256(convert_to(charter,'UTF8')),'hex')=$6 RETURNING revision`,
        [d.afterCharter, teamId, s.userId, s.orgId, beforeRevision, d.beforeDigest],
      );
      if (updated.rows[0]?.revision !== afterRevision) throw drift();
      const log = await db.query(
        `INSERT INTO torchling_governance.ai_org_changes(ai_org,author,base_revision,charter,approved_message,approved_at) VALUES($1::uuid,$2,$3::int,$4,$5,clock_timestamp())`,
        [teamId, s.userId, beforeRevision, d.afterCharter, eventId],
      );
      if (log.rowCount !== 1) throw drift();
    },
  };
}
