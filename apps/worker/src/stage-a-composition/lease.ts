import { reference } from "@rakazo/adapters/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import type { DmRelay } from "@rakazo/db/stage-a";

// A lease belongs to the worker that consumes the iterator. Call exitEvidence
// only after iterator.return(), pending writes and the claim transaction settle.
export function leaseTracker(): Pick<DmRelay, "acquire" | "exitEvidence"> {
  const leases = new Map<
    string,
    { connection: PoolClient; pid: number; lost: () => void; healthy: boolean }
  >();
  return {
    async acquire(run, abort, connection) {
      if (leases.has(run)) throw Error("重复持有");
      // The caller owns the lease client from BEGIN through exit proof.
      const entry = {
        connection,
        pid: 0,
        lost: () => {
          entry.healthy = false;
          abort();
        },
        healthy: true,
      };
      connection.on("error", entry.lost);
      connection.on("end", entry.lost);
      try {
        const row = (
          await connection.query(
            "select pg_backend_pid() as pid,pg_try_advisory_lock(hashtextextended($1,1)) as held",
            [run],
          )
        ).rows[0];
        if (!row?.held || !entry.healthy) throw Error("执行锁不可用");
        entry.pid = row.pid;
        leases.set(run, entry);
      } catch (e) {
        connection.off("error", entry.lost);
        connection.off("end", entry.lost);
        throw e;
      }
    },
    async exitEvidence(run) {
      const held = leases.get(run);
      if (!held) return null;
      leases.delete(run);
      const { connection, pid, lost } = held;
      try {
        if (!held.healthy) return null;
        const row = (
          await connection.query(
            "select pg_backend_pid() as pid,pg_advisory_unlock(hashtextextended($1,1)) as released,clock_timestamp() as ended",
            [run],
          )
        ).rows[0];
        if (!held.healthy || !row?.released || row.pid !== pid) return null;
        return {
          runId: run,
          locksReleased: true,
          exitProof: reference(run, "1", [pid, row.ended.toISOString(), row.released]),
        };
      } finally {
        connection.off("error", lost);
        connection.off("end", lost);
      }
    },
  };
}

// Graphile uses callback checkouts only for LISTEN, and promise checkouts for
// short work. Bind query() to its original receiver (pg uses callbacks internally).
export function graphileConnections(queries: Pool, listeners: Pool): Pool {
  return new Proxy(queries, {
    get(pool, key) {
      if (key === "connect")
        return (callback?: Parameters<Pool["connect"]>[0]) =>
          callback ? listeners.connect(callback) : pool.connect();
      const value = Reflect.get(pool, key);
      return typeof value === "function" ? value.bind(pool) : value;
    },
  });
}

export function workerBudget(max: number, queues: boolean, chat: boolean) {
  const resident = (queues ? 3 : 0) + 1 + Number(chat);
  const leases = chat ? Math.min(4, Math.max(1, Math.floor((max - resident) / 2))) : 0;
  const queries = max - resident - leases;
  if (queries < 2)
    throw Error(`DB_POOL_MAX must be at least ${resident + (chat ? 1 : 0) + 2} for this worker`);
  return { resident, leases, queries };
}
