import { randomUUID } from "node:crypto";
import type { Ref, Scope } from "@rakazo/contracts/stage-a";
import { RefSchema, ScopeSchema } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
export async function bindScope(tx: Pick<PoolClient, "query">, scope: Scope) {
  const { orgId, spaceId, userId } = ScopeSchema.parse(scope);
  await tx.query(
    "SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
    [orgId, spaceId, userId],
  );
}
export async function append(
  tx: Pick<PoolClient, "query">,
  scope: Scope,
  stream: string,
  operation: string,
  kind: string,
  object: Ref,
  detail: string | null = null,
  part = 0,
) {
  RefSchema.parse(object);
  const { orgId, spaceId, userId } = scope;
  const key = [orgId, spaceId, stream];
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify(key)]);
  const result = await tx.query<{ event_id: string; seq: string }>(
    `INSERT INTO torchling_governance.a_event
 (org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,rev_after,digest,detail_ref,recipient_ref,part)
 SELECT $1,$2,$3,coalesce(max(seq),0)+1,$4,$5,$6,$7,$8,$9,$10,$11,$7,$12
 FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3
 RETURNING event_id,seq`,
    [
      ...key,
      randomUUID(),
      operation,
      kind,
      userId,
      object.id,
      object.rev,
      object.digest,
      detail,
      part,
    ],
  );
  const row = result.rows[0]!;
  await tx.query("SELECT pg_notify('a_live',$1)", [row.event_id]);
  return row;
}
export async function registerTurn(
  tx: PoolClient,
  scope: Scope,
  message: string,
  turn: string,
  parent?: string,
) {
  const { orgId, spaceId, userId, threadId, channel } = scope;
  let root = turn;
  if (parent) {
    const found = await tx.query<{ root_turn: string }>(
      `SELECT r.root_turn FROM torchling_governance.a_turn_control p
 JOIN torchling_governance.a_turn_control r ON (r.org,r.space_id,r.turn_id)=(p.org,p.space_id,p.root_turn)
 WHERE p.org=$1 AND p.space_id=$2 AND p.turn_id=$3 AND p.message_id=$4 AND p.conversation_id=$5 AND r.disposition_id IS NULL AND r.stop_state='active' AND p.stop_state='active' FOR UPDATE OF r`,
      [orgId, spaceId, parent, message, threadId],
    );
    if (!found.rows[0]) throw Error("原消息已停止或无权继续");
    root = found.rows[0].root_turn;
  }
  await tx.query(
    `INSERT INTO torchling_governance.a_turn_control(org,space_id,channel,conversation_id,message_id,turn_id,sender_id,root_turn,parent_turn) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [orgId, spaceId, channel, threadId, message, turn, userId, root, parent ?? null],
  );
}
export async function activeHolder(tx: PoolClient, scope: Scope, turn: string, runRef: string) {
  const row = await tx.query(
    `SELECT 1 FROM torchling_governance.a_turn_control t JOIN torchling_governance.a_turn_control r ON (r.org,r.space_id,r.turn_id)=(t.org,t.space_id,t.root_turn)
 WHERE t.org=$1 AND t.space_id=$2 AND t.conversation_id=$3 AND t.sender_id=$4 AND t.turn_id=$5 AND t.run_ref=$6
 AND t.started_at IS NOT NULL AND t.stop_state='active' AND r.stop_state='active' AND r.disposition_id IS NULL FOR SHARE OF r,t`,
    [scope.orgId, scope.spaceId, scope.threadId, scope.userId, turn, runRef],
  );
  return row.rowCount === 1;
}
