import { createHash } from "node:crypto";
import { launchIssues, WorkflowDraftSchema } from "@rakazo/contracts";
import { startPrivateWorkflow } from "@rakazo/db";
import { authorize } from "../torchling-work/access.ts";
import { bindRun } from "../torchling-work/bot-delivery.ts";

// Never mint or retroactively grant a completed run. The normal authority,
// task, creation time and revision checks all apply, including during replay.
export async function linkRun(pool, ring, scope, workId, runId) {
  const tx = await pool.connect();
  try {
    await tx.query("BEGIN");
    const ctx = await authorize(tx, scope, ring);
    await bindRun(ctx, { workId, runId, expectedRevision: 1 });
    await tx.query("COMMIT");
  } catch (error) {
    await tx.query("ROLLBACK");
    throw error;
  } finally {
    tx.release();
  }
}

// The operator drains this one private approval flow inline. It never grants
// coordinator authority, schedules external work or simulates a user's verdict.
export async function stageReview(prisma, scope, uuid, workId, bot, answer) {
  const { org, spaceId, userId } = scope;
  const id = uuid(workId + "flow"),
    draft = uuid(workId + "draft"),
    businessTask = "order/" + workId;
  const nodes = ["START", "HUMAN_APPROVAL", "END"].map((kind, i) => ({
    kind,
    id: uuid(id + kind),
    name: ["接收转化率复核结果", "核对首单样本并验收", "完成复核"][i],
    x: i * 260,
    y: 120,
    botId: i === 1 ? bot.id : "",
    role: i === 1 ? bot.name : "",
    input: "协同回传",
    output: "首单转化率复核记录",
    criteria: "核对试用客户、首单及去重口径",
  }));
  const definition = WorkflowDraftSchema.parse({
    schemaVersion: 1,
    name: "试用转化与样本复核",
    category: "客户运营",
    nodes,
    edges: nodes
      .slice(1)
      .map((n, i) => ({ from: nodes[i].id, to: n.id, condition: "", maxReturns: 0 })),
  });
  if (launchIssues(definition).length) throw Error("核验流程校验失败");
  await prisma.$transaction(async (tx) => {
    const [prior] =
      await tx.$queryRaw`SELECT id FROM torchling_governance.workflow_instances WHERE org=${org} AND owner_id=${userId} AND space_id=${spaceId} AND id=${id}::uuid`;
    if (prior) return;
    const [work] =
      await tx.$queryRaw`SELECT w.id,w.revision,w.state FROM torchling_governance.work_orders w JOIN torchling_governance.work_run_grants g ON (g.org,g.space_id,g.work_id,g.bot_id,g.granted_by)=(w.org,w.space_id,w.id,w.lead_bot_id,w.creator_id) JOIN public.runs r ON r.id=g.run_id AND r.status='completed' WHERE w.org=${org} AND w.space_id=${spaceId} AND w.creator_id=${userId} AND w.reviewer_id=${userId} AND w.id=${workId}::uuid AND w.lead_bot_id=${bot.id} AND w.state='pending_review' FOR SHARE OF w`;
    if (!work) return;
    const json = JSON.stringify(definition);
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_draft_revisions(org,owner_id,space_id,draft_id,revision,definition) VALUES(${org},${userId},${spaceId},${draft}::uuid,1,${json}::jsonb)`;
    await tx.$executeRaw`INSERT INTO torchling_governance.workflow_releases(org,owner_id,space_id,draft_id,revision,definition) VALUES(${org},${userId},${spaceId},${draft}::uuid,1,${json}::jsonb)`;
    await tx.$executeRaw`INSERT INTO torchling_governance.business_task_mirrors(org,owner_id,space_id,business_task_id) VALUES(${org},${userId},${spaceId},${businessTask}) ON CONFLICT DO NOTHING`;
    await tx.$executeRaw`UPDATE torchling_governance.business_task_mirrors SET version=${work.revision}::int,business_state=${work.state} WHERE org=${org} AND owner_id=${userId} AND space_id=${spaceId} AND business_task_id=${businessTask} AND version=0`;
    await startPrivateWorkflow(
      tx,
      org,
      { userId, spaceId },
      { id, draft, revision: 1, businessTask },
    );
    for (const [i, n] of nodes.slice(0, 2).entries()) {
      const artifact = uuid(n.id + "receipt"),
        hash = createHash("sha256").update(answer).digest("hex");
      await tx.$executeRaw`INSERT INTO torchling_governance.workflow_artifacts(id,instance,node,version,label,body,sha256) VALUES(${artifact}::uuid,${id}::uuid,${n.id}::uuid,1,${n.output},${answer},${hash})`;
      await tx.$executeRaw`UPDATE torchling_governance.workflow_node_runs SET state=${i ? "waiting" : "completed"},attempt=1,artifact=${artifact}::uuid,reason=${i ? n.criteria : null},updated_at=now() WHERE instance=${id}::uuid AND node=${n.id}::uuid AND state='pending'`;
      await tx.$executeRaw`INSERT INTO torchling_governance.workflow_events(instance,node,kind,actor,note) VALUES(${id}::uuid,${n.id}::uuid,'delivered',${userId},${artifact})`;
      if (i)
        await tx.$executeRaw`INSERT INTO torchling_governance.workflow_events(instance,node,kind,actor) VALUES(${id}::uuid,${n.id}::uuid,'review_requested',${userId})`;
    }
  });
}
