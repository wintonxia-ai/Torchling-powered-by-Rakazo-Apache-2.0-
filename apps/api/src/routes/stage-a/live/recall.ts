import { createHash, randomUUID } from "node:crypto";
import type { RecallAndStopState, Ref, Scope } from "@rakazo/contracts/stage-a";
import { IdSchema, RecallAndStopStateSchema, RevisionSchema } from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import type { Hono } from "hono";
import { z } from "zod";
import { requestBodyLimit } from "../../../http/request-body-limit.js";
export const recallBody = z.strictObject({
  conversationId: IdSchema,
  turnId: IdSchema,
  requestId: z.uuid(),
  expectedRevision: RevisionSchema,
});
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
type Control = {
  turn_id: string;
  root_turn: string;
  run_ref: string | null;
  disposition_id: string | null;
  stop_state: string;
  rev: string;
  started_at: Date | null;
  exit_proof_ref: string | null;
  proof_id: string | null;
  proof_rev: string | null;
  proof_digest: string | null;
};
export interface RecallDeps {
  pool: Pool;
  origin: string;
  authorize(
    req: Request,
    db: PoolClient,
    conversation: string,
    message: string,
  ): Promise<Scope | null>;
  invalidateApprovals(db: PoolClient, scope: Scope, turns: string[]): Promise<void>;
  receipts(
    db: PoolClient,
    scope: Scope,
    root: string,
  ): Promise<{ receipts: Ref[]; irreversible: boolean; unknown: string[] }>;
  // Adapter uses the same reducer for the work card and the message action.
  reduce(
    id: string,
    branches: {
      runId: string;
      phase: "queued" | "running" | "offline" | "completed" | "exited";
      receipts: Ref[];
      irreversible?: boolean;
      exitProof?: Ref[];
      locksReleased?: boolean;
    }[],
  ): RecallAndStopState;
}
class Conflict extends Error {}
export async function recall(
  db: PoolClient,
  deps: RecallDeps,
  scope: Scope,
  message: string,
  body: z.infer<typeof recallBody>,
  lookup = false,
) {
  const { orgId, spaceId, userId, threadId, channel } = scope;
  const key = [orgId, spaceId, channel, threadId, message, body.turnId, userId];
  if (threadId !== body.conversationId) return null;
  await db.query(
    "SELECT set_config('app.org_id',$1,true),set_config('app.space_id',$2,true),set_config('app.user_id',$3,true),set_config('app.rls_bypass','off',true)",
    [orgId, spaceId, userId],
  );
  if (channel === "service") {
    if (!/^\d{1,18}$/.test(message) || body.turnId !== threadId + ":" + message) return null;
    const source = await db.query(
      `SELECT 1 FROM torchling_governance.bot_dm_turn t JOIN torchling_governance.bot_dm d ON t.conversation=d.id
 WHERE d.org=$1 AND d.id=$2 AND d.member_id=$3 AND t.seq=$4 AND NOT torchling_governance.workbench_hidden('service',d.id::text,t.seq::text) FOR UPDATE OF t`,
      [orgId, threadId, userId, message],
    );
    if (!source.rowCount) return null;
  }
  const root = (
    await db.query<Control>(
      `SELECT * FROM torchling_governance.a_turn_control WHERE org=$1 AND space_id=$2 AND channel=$3 AND conversation_id=$4 AND message_id=$5 AND turn_id=$6 AND root_turn=turn_id AND sender_id=$7 FOR UPDATE`,
      key,
    )
  ).rows[0];
  if (!root) return null;
  const target = hash(JSON.stringify([...key, body.expectedRevision]));
  const old = (
    await db.query<{ digest: string }>(
      `SELECT digest FROM torchling_governance.a_event WHERE org=$1 AND actor=$2 AND operation_id=$3 AND kind='recall' AND stream_id=$4 AND detail_ref=$5`,
      [orgId, userId, body.requestId, root.root_turn, root.disposition_id],
    )
  ).rows[0];
  if (lookup && (!old || !root.disposition_id)) throw new Conflict();
  if (
    (old && !lookup && old.digest !== target) ||
    (!root.disposition_id && root.rev !== body.expectedRevision && root.stop_state !== "completed")
  )
    throw new Conflict();
  const id = root.disposition_id ?? randomUUID();
  const tree = [orgId, spaceId, root.root_turn];
  const rows = (
    await db.query<Control>(
      `SELECT t.*,e.object_ref AS proof_id,e.rev_after AS proof_rev,e.digest AS proof_digest
 FROM torchling_governance.a_turn_control t LEFT JOIN torchling_governance.a_event e
 ON e.org=t.org AND e.space_id=t.space_id AND e.stream_id=t.turn_id AND e.kind='released'
 AND e.event_id::text=t.exit_proof_ref AND e.operation_id=t.run_ref
 WHERE t.org=$1 AND t.space_id=$2 AND t.root_turn=$3 ORDER BY t.turn_id FOR UPDATE OF t`,
      tree,
    )
  ).rows;
  const facts = await deps.receipts(db, scope, root.root_turn);
  const branches = rows.map((r, i) => {
    const runId = r.run_ref ?? r.turn_id;
    const proof =
      r.stop_state === "stopped" && r.proof_id && r.proof_rev && r.proof_digest
        ? [{ id: r.proof_id, rev: r.proof_rev, digest: r.proof_digest }]
        : undefined;
    const phase: Parameters<RecallDeps["reduce"]>[1][number]["phase"] =
      r.stop_state === "completed"
        ? "completed"
        : proof
          ? "exited"
          : facts.unknown.includes(runId) ||
              r.stop_state === "reconciling" ||
              r.stop_state === "stopped"
            ? "offline"
            : r.started_at
              ? "running"
              : "queued";
    return {
      runId,
      phase,
      exitProof: proof,
      locksReleased: Boolean(proof),
      receipts: i === 0 ? facts.receipts : [],
      irreversible: facts.irreversible,
    };
  });
  const result = RecallAndStopStateSchema.parse(deps.reduce(id, branches));
  if (lookup) return result;
  if (!root.disposition_id) {
    await db.query(
      `UPDATE torchling_governance.a_turn_control SET disposition_id=$4,rev=rev+1,access_epoch=access_epoch+1,
 stop_state=CASE WHEN stop_state IN ('completed','stopped') THEN stop_state WHEN run_ref=ANY($5::text[]) THEN 'reconciling' WHEN started_at IS NULL THEN 'queuedCancelled' ELSE 'stopping' END
 WHERE org=$1 AND space_id=$2 AND root_turn=$3`,
      [...tree, id, facts.unknown],
    );
    if (channel === "service")
      await db.query(
        "UPDATE torchling_governance.bot_dm_turn SET state='failed' WHERE conversation=$1 AND seq=$2 AND state='pending'",
        [threadId, message],
      );
    await deps.invalidateApprovals(
      db,
      scope,
      rows.filter((r) => r.stop_state === "active").map((r) => r.turn_id),
    );
    for (const r of rows)
      if (r.run_ref && r.stop_state === "active")
        await db.query("SELECT pg_notify('a_stop',$1)", [r.run_ref]);
  }
  if (!old) {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [JSON.stringify(tree)]);
    await db.query(
      `INSERT INTO torchling_governance.a_event(org,space_id,stream_id,seq,event_id,operation_id,kind,actor,object_ref,rev_before,rev_after,digest,detail_ref,recipient_ref)
 SELECT $1,$2,$3,coalesce(max(seq),0)+1,$4,$5,'recall',$6,$3,$7,$8,$9,$10,$6 FROM torchling_governance.a_event WHERE org=$1 AND space_id=$2 AND stream_id=$3`,
      [
        ...tree,
        randomUUID(),
        body.requestId,
        userId,
        root.rev,
        String(BigInt(root.rev) + (root.disposition_id ? 0n : 1n)),
        target,
        id,
      ],
    );
    await db.query("SELECT pg_notify('a_live',$1)", [threadId]);
  }
  return result;
}
export function mountRecall(app: Hono, deps: RecallDeps) {
  const path = "/api/v1/torchling/stage-a/messages/:messageId/recall";
  for (const lookup of [false, true]) {
    const endpoint = lookup ? path + "/status" : path;
    app.use(endpoint, requestBodyLimit(2048));
    app.post(endpoint, async (c) => {
      c.header("Cache-Control", "private, no-store");
      if (
        c.req.header("Origin") !== deps.origin ||
        c.req.header("content-type")?.split(";")[0] !== "application/json" ||
        new URL(c.req.url).search
      )
        return c.json({ error: "请求来源无效" }, 403);
      let data: unknown;
      try {
        data = await c.req.json();
      } catch {
        return c.json({ error: "请求内容无法解析，请从原消息重新操作。" }, 400);
      }
      const body = recallBody.safeParse(data);
      if (!body.success) return c.json({ error: "请从原消息重新操作" }, 400);
      const db = await deps.pool.connect();
      try {
        await db.query("BEGIN");
        const mid = c.req.param("messageId");
        if (!mid) throw new Conflict();
        const scope = await deps.authorize(c.req.raw, db, body.data.conversationId, mid);
        const state = scope && (await recall(db, deps, scope, mid, body.data, lookup));
        if (!state) {
          await db.query("ROLLBACK");
          return c.json({ error: "消息已不可读" }, 403);
        }
        await db.query("COMMIT");
        return c.json(state);
      } catch (error) {
        await db.query("ROLLBACK");
        if (error instanceof Conflict || (error as { code?: string }).code === "23505")
          return c.json({ error: "消息已变化，请重新核对" }, 409);
        return c.json({ error: "撤回结果尚未确认，请查看任务进度" }, 503);
      } finally {
        db.release();
      }
    });
  }
}
