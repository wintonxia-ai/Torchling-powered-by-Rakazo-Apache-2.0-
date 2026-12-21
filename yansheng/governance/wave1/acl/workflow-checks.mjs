import { randomUUID } from "node:crypto";
import { check } from "./local.mjs";
import { bindTaskRole, effectiveTaskRoles } from "./runtime.test-support.mjs";

export async function workflow({ prisma, pool }, a) {
  const d = randomUUID(),
    i = randomUUID(),
    n = randomUUID();
  const scope = { ...a, taskId: i + "/" + n };
  const roles = await effectiveTaskRoles(prisma, a.org, scope);
  await bindTaskRole(prisma, a.org, scope, roles[0]);
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL search_path=pg_catalog,torchling_governance,public");
    await c.query("UPDATE task_role_bindings SET skill_manifest='[]' WHERE org=$1 AND task=$2", [
      a.org,
      scope.taskId,
    ]);
    const args = [a.org, a.userId, a.spaceId, d];
    await c.query(
      "INSERT INTO workflow_draft_revisions(org,owner_id,space_id,draft_id,revision,definition) VALUES($1,$2,$3,$4,1,'{}')",
      args,
    );
    await c.query(
      "INSERT INTO workflow_releases(org,owner_id,space_id,draft_id,revision,definition) VALUES($1,$2,$3,$4,1,'{}')",
      args,
    );
    await c.query(
      `INSERT INTO workflow_instances(id,org,owner_id,space_id,draft_id,revision,coordinator,grant_revision,state,business_task_id)
   VALUES($5,$1,$2,$3,$4,1,$6,1,'running','fixture') ON CONFLICT DO NOTHING`,
      [...args, i, a.botId],
    );
    await c.query("INSERT INTO workflow_node_runs(instance,node,state) VALUES($1,$2,'pending')", [
      i,
      n,
    ]);
    const claimed = await c.query(
      `UPDATE workflow_node_runs SET state='running',attempt=1,lease=gen_random_uuid(),expires_at=now()+interval '3 minutes',updated_at=now()
   WHERE instance=$1 AND node=$2 AND state='pending' RETURNING instance`,
      [i, n],
    );
    check(claimed.rowCount === 1, "workflow claim");
    await c.query(
      "INSERT INTO workflow_events(instance,node,kind,actor,note) VALUES($1,$2,'started',$3,'test')",
      [i, n, a.userId],
    );
    await c.query(
      `INSERT INTO workflow_artifacts(id,instance,node,version,label,body,sha256)
   VALUES(gen_random_uuid(),$1,$2,1,'test','test',encode(sha256(convert_to('test','UTF8')),'hex'))`,
      [i, n],
    );
    await c.query(
      "UPDATE workflow_node_runs SET state='completed',lease=NULL,expires_at=NULL WHERE instance=$1 AND node=$2",
      [i, n],
    );
    await c.query("UPDATE workflow_instances SET state='completed',updated_at=now() WHERE id=$1", [
      i,
    ]);
    const { rowCount } = await c.query(
      "SELECT FROM sync_outbox o JOIN workflow_instances w ON w.id=o.instance AND w.event_version=o.version WHERE w.id=$1 AND o.disposition='pending'",
      [i],
    );
    check(rowCount === 1, "trigger and identity sequence");
    await c.query(
      `INSERT INTO task_delegations(org,uid,space,initiator,thread,parent_run,source_message,executor,kind)
   VALUES($1,$2,$3,$4,'acl-thread','acl-run','acl-msg',$4,'bot')`,
      [a.org, a.userId, a.spaceId, a.botId],
    );
    await c.query(
      "UPDATE task_delegations SET result_message='acl-reply',return_run='acl-run-2',returned_at=now() WHERE parent_run='acl-run'",
    );
    console.log("workflow pin, instance, node, event, outbox, artifact, delegation OK");
  } finally {
    await c.query("ROLLBACK");
    c.release();
  }
}
