import { randomUUID } from "node:crypto";
import { createPrivateAiTeam } from "@rakazo/db";
import { bindScope, drift } from "@rakazo/db/stage-a";
import type { ProposalApply as Apply, Prepared } from "./schemas.js";
export async function prepareOrganization({
  db,
  tx,
  plan,
  s,
  session,
  row,
}: Apply): Promise<Prepared> {
  const d = plan.result.diff;
  if (!("orgKind" in d) || row.scope_kind !== "personal_home" || row.state !== "pending")
    throw drift();
  const plannedSpaceId = randomUUID();
  await db.query(
    "SELECT set_config('app.evolution_proposal_id',$1,true),set_config('app.planned_space_id',$2,true)",
    [row.id, plannedSpaceId],
  );
  const members = [d.leader, ...d.initialMembers].map((x) => ({
    template: x.templateId,
    name: x.botName,
    initialDuties: x.initialDuties,
  }));
  const teamId = await createPrivateAiTeam(
    tx,
    s.orgId,
    s.userId,
    { name: d.orgName, kind: d.orgKind, charter: d.charter, requestId: row.id, members },
    false,
    session.sessionId,
    { skipPrecheckRowLock: true, plannedSpaceId },
  );
  const { rows } = await db.query<{ leader: string; thread: string; count: number }>(
    `SELECT a.leader,t.id AS thread,(SELECT count(*)::int FROM torchling_governance.ai_org_members m WHERE m.ai_org=a.id) AS count
 FROM torchling_governance.ai_organizations a JOIN public.bots b ON b.id=a.leader AND b."spaceId"=a.space_id AND b."userId"=a.owner_id AND b."archivedAt" IS NULL
 JOIN public.threads t ON t."botId"=b.id AND t."isHome"=true AND t."userId"=b."userId" AND t."spaceId"=a.space_id AND t."groupId" IS NULL AND t."externalConversationId" IS NULL
 WHERE a.id=$1::uuid AND a.org=$2 AND a.owner_id=$3 AND a.space_id=$4 AND a.request_id=$5::uuid AND a.space_id=current_setting('app.space_id',true)`,
    [teamId, s.orgId, s.userId, plannedSpaceId, row.id],
  );
  const entry = rows[0];
  if (rows.length !== 1 || !entry?.leader || !entry.thread || entry.count !== members.length)
    throw drift();
  await bindScope(db, s);
  if (
    (await db.query("SELECT current_setting('app.space_id',true) AS home")).rows[0]?.home !==
    s.spaceId
  )
    throw drift();
  return {
    resultRef: "ai_org:" + teamId,
    rollbackRevision: null,
    readback: {
      teamId,
      spaceId: plannedSpaceId,
      leaderBotId: entry.leader,
      leaderThreadId: entry.thread,
      teamName: d.orgName,
      memberCount: members.length,
      orgKind: d.orgKind,
    },
    async publish() {
      // Creation and verification precede the audit pair in the same transaction.
    },
  };
}
