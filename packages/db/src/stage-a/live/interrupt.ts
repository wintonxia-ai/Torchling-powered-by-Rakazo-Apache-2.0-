import { IdSchema } from "@rakazo/contracts/stage-a";
import type { Pool } from "pg";
// Dedicated LISTEN connection. PostgreSQL delivers a_stop only after the
// withdrawal commits. A lost link closes admission and aborts local holders.
export async function listenForStops(pool: Pool) {
  const connection = await pool.connect();
  const holders = new Map<string, () => void>();
  let closed = false;
  const lost = () => {
    if (closed) return;
    closed = true;
    for (const stop of holders.values()) stop();
    holders.clear();
  };
  connection.on("error", lost);
  connection.on("end", lost);
  connection.on("notification", ({ channel, payload }) => {
    if (!closed && channel === "a_stop" && payload) holders.get(payload)?.();
  });
  try {
    await connection.query("LISTEN a_stop");
  } catch (error) {
    connection.release(true);
    throw error;
  }
  return {
    watch(run: string, stop: () => void) {
      IdSchema.parse(run);
      if (closed || holders.has(run)) throw Error("停止通道不可用");
      holders.set(run, stop);
      return () => {
        if (holders.get(run) === stop) holders.delete(run);
      };
    },
    close() {
      lost();
      connection.release(true);
    },
  };
}
