import type { LocalRuntimeProtocol } from "@rakazo/contracts/stage-a";
import type { PoolClient } from "pg";
import { requireBindingRole, runtimeDigest } from "./profiles.js";
export type Receipt = Extract<LocalRuntimeProtocol, { kind: "event" }>;
export type RunScope = {
  org: string;
  spaceId: string;
  userId: string;
  commandId: string;
  operationId: string;
};
// Invoke in the authorized tenant transaction after checking the device,
// current binding and scope of each advertised run. Never echo a peer's ACK.
export async function readReceiptCursor(
  client: PoolClient,
  runId: string,
  scope: Pick<RunScope, "org" | "spaceId" | "userId" | "commandId"> & { installationId: string },
) {
  const result = await client.query<{ ack: string }>(
    `SELECT receipt_cursor::text AS ack
 FROM torchling_governance.a_local_run
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND run_id=$4
 AND command_id=$5 AND installation_id=$6 AND state<>'frozen'`,
    [scope.org, scope.spaceId, scope.userId, runId, scope.commandId, scope.installationId],
  );
  const row = result.rows[0];
  if (!row) throw Error("receipt unavailable");
  return { runId, ack: row.ack };
}
// The tenant pool sets actor and space. Verify the live lease and binding under
// the same lock, before checking for duplicates. Returning from transaction commits.
export async function persistEvent(
  transaction: <T>(fn: (client: PoolClient) => Promise<T>) => Promise<T>,
  authorize: (client: PoolClient, event: Receipt) => Promise<RunScope>,
  event: Receipt,
) {
  const seq = BigInt(event.seq);
  if (seq < 1n || seq > 9223372036854775807n) throw Error("sequence range");
  return transaction(async (client) => {
    const { org, spaceId, userId, commandId, operationId } = await authorize(client, event);
    const scope = [org, spaceId, userId, event.runId, commandId];
    const run = await client.query<{ cursor: string; state: string }>(
      `SELECT receipt_cursor::text AS cursor,state FROM torchling_governance.a_local_run
 WHERE org=$1 AND space_id=$2 AND user_id=$3 AND run_id=$4 AND command_id=$5 FOR UPDATE`,
      scope,
    );
    const record = run.rows[0];
    if (!record || record.state === "frozen") throw Error("run unavailable");
    const values = [
      ...scope,
      event.seq,
      event.eventId,
      operationId,
      event.code,
      event.payload.digest,
      JSON.stringify([
        event.payload.id,
        event.payload.rev,
        ...(event.receipt ? [event.receipt] : []),
      ]),
    ];
    const inserted = await client.query(
      `INSERT INTO torchling_governance.a_local_event
 (org,space_id,user_id,run_id,command_id,seq,event_id,operation_id,kind,payload_digest,evidence_ref)
 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
      values,
    );
    if (!inserted.rowCount) {
      const replay = await client.query(
        `SELECT 1 FROM torchling_governance.a_local_event WHERE org=$1 AND space_id=$2 AND user_id=$3
 AND run_id=$4 AND command_id=$5 AND seq=$6 AND event_id=$7 AND operation_id=$8 AND kind=$9 AND payload_digest=$10 AND evidence_ref=$11`,
        values,
      );
      if (!replay.rowCount) {
        await client.query(
          "UPDATE torchling_governance.a_local_run SET state='frozen' WHERE run_id=$1",
          [event.runId],
        );
        return { conflict: true as const };
      }
    }
    const next = await client.query<{ cursor: string; highest: string }>(
      `WITH arrivals AS (
 SELECT seq,row_number() OVER (ORDER BY seq) AS n FROM torchling_governance.a_local_event WHERE run_id=$1 AND seq>$2)
 SELECT coalesce(max(seq) FILTER (WHERE seq-n=$2),$2)::text AS cursor,coalesce(max(seq),$2)::text AS highest FROM arrivals`,
      [event.runId, record.cursor],
    );
    const row = next.rows[0];
    if (!row) throw Error("missing cursor");
    if (record.cursor !== row.cursor)
      await client.query(
        "UPDATE torchling_governance.a_local_run SET receipt_cursor=$1 WHERE run_id=$2",
        [row.cursor, event.runId],
      );
    return {
      conflict: false as const,
      throughSeq: row.cursor,
      gap: BigInt(row.highest) > BigInt(row.cursor),
    };
  });
}

// The event role cannot release a lock and the binding role cannot read events.
// Carry a committed contiguous proof across the boundary and compare the locked run.
export async function releaseAfterReceipt(
  db: PoolClient,
  runId: string,
  digest: string,
  status: "completed" | "stopped" | "failed",
  proof: string,
  receiptDigest?: string,
) {
  await requireBindingRole(db);
  if (
    proof !==
    runtimeDigest({ runId, digest, status, active: 0, workspaceReleased: true, receiptDigest })
  )
    throw Error("missing exit proof");
  const { rowCount } = await db.query(
    `UPDATE torchling_governance.a_local_run SET state=$3,lock_released_at=clock_timestamp()
 WHERE run_id=$1 AND checkpoint_ref::jsonb->>'digest'=$2 AND receipt_cursor=2 AND state IN ('running','stopping') AND lock_released_at IS NULL`,
    [runId, digest, status],
  );
  return rowCount === 1;
}
