import { createHash, randomUUID } from "node:crypto";
import type { Ref, Scope, StreamFrame } from "@rakazo/contracts/stage-a";
import { RefSchema, StreamFrameSchema } from "@rakazo/contracts/stage-a";
import type { Pool, PoolClient } from "pg";
import { activeHolder, append, bindScope } from "./ledger.js";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
export interface DmRelay {
  acquire?(run: string, abort: () => void, claim: PoolClient): Promise<void>;
  exitEvidence?(
    run: string,
  ): Promise<{ runId: string; exitProof: Ref; locksReleased: true } | null>;
  watch(run: string, abort: () => void): () => void;
  publish(scope: Scope, frame: StreamFrame): Promise<void>;
  readable(tx: PoolClient, scope: Scope, message: string): Promise<boolean>;
}
interface Holder {
  runRef: string;
  epoch: string;
  signal: AbortSignal;
  authorize(): Promise<boolean>;
  emit(frame: StreamFrame): Promise<void>;
  release(): Promise<boolean>;
  finish(db: PoolClient): Promise<boolean>;
  complete(db: PoolClient, answer: string | null, seq: number): Promise<void>;
}
export function privateLive(
  pool: Pool,
  relay: DmRelay,
): { claim(tx: PoolClient, scope: Scope, message: string): Promise<Holder | null> } {
  return {
    async claim(tx: PoolClient, scope: Scope, message: string) {
      await bindScope(tx, scope);
      const turnId = `${scope.threadId}:${message}`,
        runRef = randomUUID();
      const args = [scope.orgId, scope.spaceId, turnId, runRef];
      const row = (
        await tx.query<{ access_epoch: string }>(
          `UPDATE torchling_governance.a_turn_control
 SET started_at=clock_timestamp(),run_ref=$4 WHERE org=$1 AND space_id=$2 AND turn_id=$3 AND stop_state='active'
 AND sender_id=$5 AND run_ref IS NULL AND disposition_id IS NULL AND message_id=$6 AND channel='service'
 RETURNING access_epoch`,
          [...args, scope.userId, message],
        )
      ).rows[0];
      if (!row) return null;
      const controller = new AbortController();
      const release = relay.watch(runRef, () => controller.abort());
      try {
        await relay.acquire?.(runRef, () => controller.abort(), tx);
      } catch (e) {
        release();
        throw e;
      }
      const epoch = row.access_epoch;
      let evidence: Ref | undefined;
      return {
        runRef,
        epoch,
        signal: controller.signal,
        async authorize() {
          const db = await pool.connect();
          try {
            await db.query("BEGIN");
            await bindScope(db, scope);
            const allowed =
              !controller.signal.aborted &&
              (await activeHolder(db, scope, turnId, runRef)) &&
              (await relay.readable(db, scope, message));
            await db.query("COMMIT");
            return allowed;
          } catch (error) {
            await db.query("ROLLBACK");
            throw error;
          } finally {
            db.release();
          }
        },
        async emit(frame: StreamFrame) {
          controller.signal.throwIfAborted();
          await relay.publish(scope, StreamFrameSchema.parse(frame));
        },
        async release() {
          release();
          try {
            const report = await relay.exitEvidence?.(runRef);
            if (report?.runId === runRef && report.locksReleased === true)
              evidence = RefSchema.parse(report.exitProof);
          } catch {
            // A missing response never constitutes proof of exit.
          }
          return !!evidence;
        },
        async finish(db: PoolClient) {
          await bindScope(db, scope);
          const original = await db.query(
            "SELECT 1 FROM torchling_governance.bot_dm_turn WHERE conversation=$1 AND seq=$2 FOR UPDATE",
            [scope.threadId, message],
          );
          if (!original.rowCount) return false;
          const locked = (
            await db.query<{ stop_state: string; disposition_id: string | null; rev: string }>(
              `SELECT stop_state,disposition_id,rev FROM torchling_governance.a_turn_control WHERE org=$1 AND space_id=$2 AND turn_id=$3 AND run_ref=$4 FOR UPDATE`,
              args,
            )
          ).rows[0];
          if (!locked) return false;
          if (!locked.disposition_id) return locked.stop_state === "active";
          if (["stopping", "reconciling"].includes(locked.stop_state)) {
            if (!evidence) {
              await db.query(
                "UPDATE torchling_governance.a_turn_control SET stop_state='reconciling',rev=rev+1 WHERE org=$1 AND space_id=$2 AND turn_id=$3 AND run_ref=$4 AND stop_state='stopping'",
                args,
              );
              await db.query("SELECT pg_notify('a_live',$1)", [scope.threadId]);
              return false;
            }
            const proof = await append(db, scope, turnId, runRef, "released", evidence);
            await db.query(
              `UPDATE torchling_governance.a_turn_control SET stop_state='stopped',exit_proof_ref=$5,rev=rev+1
 WHERE org=$1 AND space_id=$2 AND turn_id=$3 AND run_ref=$4`,
              [...args, proof.event_id],
            );
            // Wake the sender's workspace as well as the service-space ledger.
            await db.query("SELECT pg_notify('a_live',$1)", [scope.threadId]);
          }
          return false;
        },
        async complete(db: PoolClient, answer: string | null, seq: number) {
          const ref = { id: turnId, rev: String(seq), digest: digest(answer ?? "") };
          const updated = await db.query(
            `UPDATE torchling_governance.a_turn_control SET stop_state='completed',rev=rev+1
 WHERE org=$1 AND space_id=$2 AND turn_id=$3 AND run_ref=$4 AND disposition_id IS NULL AND stop_state='active'`,
            args,
          );
          if (updated.rowCount !== 1) throw Error("本轮已经结束");
          await append(db, scope, turnId, runRef, answer ? "end" : "error", ref);
        },
      };
    },
  };
}

type DmProof = {
  org: string;
  spaceId: string;
  userId: string;
  botId: string;
  conversation: string;
  message: string;
  turnId: string;
  runId: string;
  holder: string;
  fence: string;
};
// Checked by A2 before routing and again around model/tool work. A proof is
// tied to one persisted holder, never to the caller's transaction identifier.
export function verifyDm(pool: Pool, readable: DmRelay["readable"]) {
  return async (proof: DmProof, signal: AbortSignal) => {
    signal.throwIfAborted();
    const { org, spaceId, userId, botId, conversation, message, turnId, runId, holder, fence } =
      proof;
    if (turnId !== `${conversation}:${message}` || runId !== turnId)
      return { ...proof, active: false };
    const scope: Scope = {
      orgId: org,
      spaceId,
      userId,
      botId,
      threadId: conversation,
      channel: "service",
    };
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await bindScope(db, scope);
      const row = await db.query(
        `SELECT 1 FROM torchling_governance.a_turn_control c JOIN torchling_governance.bot_dm d
 ON c.org=d.org AND c.conversation_id=d.id::text AND c.sender_id=d.member_id
 WHERE c.org=$1 AND c.space_id=$2 AND c.sender_id=$3 AND d.bot=$4 AND c.conversation_id=$5 AND c.message_id=$6
 AND c.turn_id=$7 AND c.run_ref=$8 AND c.access_epoch::text=$9 AND c.stop_state='active' AND c.channel='service'
 AND c.disposition_id IS NULL AND c.root_turn=c.turn_id AND c.started_at IS NOT NULL FOR SHARE OF c`,
        [org, spaceId, userId, botId, conversation, message, turnId, holder, fence],
      );
      const active = row.rowCount === 1 && (await readable(db, scope, message));
      signal.throwIfAborted();
      await db.query("COMMIT");
      return { ...proof, active };
    } catch (e) {
      await db.query("ROLLBACK");
      throw e;
    } finally {
      db.release();
    }
  };
}
