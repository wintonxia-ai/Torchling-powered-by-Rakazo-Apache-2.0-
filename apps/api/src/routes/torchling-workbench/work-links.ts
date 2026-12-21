import type { PrismaClient } from "@rakazo/db";
import { contentEncryptionOf } from "@rakazo/db";
import { content } from "../torchling-work/storage.js";
import type { Subject } from "./insights.js";

type LinkRow = {
  id: string;
  title: string;
  run: string;
  task: string;
  sender: string | null;
  sent: string | null;
  result: string | null;
  executor: string;
  state: string;
  revision: number;
  node: string | null;
  instance: string | null;
  label: string | null;
  node_state: string | null;
  at: Date;
  delivery: string | null;
  mine: boolean;
};
export async function workLinks(db: PrismaClient, scope: Subject, wholeTeam = false) {
  const { org, userId, botId, spaceId } = scope;
  const rows = await db.$queryRaw<LinkRow[]>`
 SELECT w.id,w.title,g.run_id AS run,g.task_id AS task,g.bot_id AS executor,
 d.initiator AS sender,d.sent_message AS sent,d.result_message AS result,w.state,w.revision,
 n.node,n.instance,n.label,n.node_state,e.occurred_at AS at,e.delivery_id AS delivery,
 w.state='pending_review' AND w.reviewer_id=${userId} AND NOT EXISTS(
  SELECT FROM torchling_governance.work_review_ledger(w.org,w.space_id,w.id) a WHERE a.active AND a.delivery_id=w.current_delivery_id) AS mine
 FROM torchling_governance.work_run_grants g
 JOIN torchling_governance.work_orders w ON (w.org,w.space_id,w.id,w.lead_bot_id,w.creator_id)=(g.org,g.space_id,g.work_id,g.bot_id,g.granted_by)
 JOIN public.runs r ON (r.id,r."taskId",r."spaceId",r."botId",r."userId")=(g.run_id,g.task_id,g.space_id,g.bot_id,g.granted_by)
 JOIN torchling_governance.work_events e ON (e.org,e.space_id,e.work_id,e.revision)=(w.org,w.space_id,w.id,w.revision)
 LEFT JOIN torchling_governance.task_delegations d ON (d.org,d.space,d.uid,d.child_run,d.executor)=(g.org,g.space_id,g.granted_by,g.run_id,g.bot_id) AND coalesce(d.executor_space,d.space)=g.space_id
 LEFT JOIN LATERAL (
   SELECT i.id AS instance,nr.node,nr.state AS node_state,x->>'name' AS label FROM torchling_governance.workflow_instances i
   JOIN torchling_governance.workflow_releases v USING(org,owner_id,draft_id,revision)
   JOIN torchling_governance.workflow_node_runs nr ON nr.instance=i.id
   JOIN LATERAL jsonb_array_elements(v.definition->'nodes') x ON x->>'id'=nr.node::text
   WHERE i.org=w.org AND i.owner_id=${userId} AND i.space_id=w.space_id AND i.business_task_id='order/'||w.id::text
   AND i.state IN ('running','paused','failed') AND nr.state IN ('waiting','running','failed')
   ORDER BY nr.updated_at DESC LIMIT 1
 ) n ON true
 WHERE w.org=${org} AND w.space_id=${spaceId} AND (w.creator_id=${userId} OR w.reviewer_id=${userId})
 AND w.showcase_archived_at IS NULL
 AND EXISTS(SELECT FROM torchling_governance.work_people(w.org,w.space_id,${userId}))
 AND (${wholeTeam} OR g.bot_id=${botId} OR d.initiator=${botId})
 ORDER BY g.granted_at DESC LIMIT 80`;
  const codec = { org, spaceId, ring: contentEncryptionOf(db)?.ring };
  return Promise.all(
    rows.map(async (row) => ({
      ...row,
      spaceId,
      title: await content(codec, "work_orders", row.id).open("title", row.title),
    })),
  );
}
