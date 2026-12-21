import { reference } from "@rakazo/adapters/stage-a";
import type { Pool, PoolClient } from "@rakazo/db";
import type { DmRelay } from "@rakazo/db/stage-a";

// A lease belongs to the worker that consumes the iterator. Call exitEvidence
// only after iterator.return(), pending writes and the claim transaction settle.
export function leaseTracker(pool: Pool): Pick<DmRelay, "acquire" | "exitEvidence"> {
  const leases = new Map<
    string,
    { connection: PoolClient; pid: number; lost: () => void; healthy: boolean }
  >();
  return {
    async acquire(run, abort) {
      if (leases.has(run)) throw Error("重复持有");
      const connection = await pool.connect();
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
        connection.release(true);
        throw e;
      }
    },
    async exitEvidence(run) {
      const held = leases.get(run);
      if (!held) return null;
      leases.delete(run);
      const { connection, pid, lost } = held;
      let clean = false;
      try {
        if (!held.healthy) return null;
        const row = (
          await connection.query(
            "select pg_backend_pid() as pid,pg_advisory_unlock(hashtextextended($1,1)) as released,clock_timestamp() as ended",
            [run],
          )
        ).rows[0];
        if (!held.healthy || !row?.released || row.pid !== pid) return null;
        clean = true;
        return {
          runId: run,
          locksReleased: true,
          exitProof: reference(run, "1", [pid, row.ended.toISOString(), row.released]),
        };
      } finally {
        connection.off("error", lost);
        connection.off("end", lost);
        connection.release(!clean);
      }
    },
  };
}
