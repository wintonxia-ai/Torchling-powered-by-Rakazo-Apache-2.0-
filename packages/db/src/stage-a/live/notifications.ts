import { IdSchema } from "@rakazo/contracts/stage-a";
import type { Pool } from "pg";

// One dedicated listener per process. These notifications are hints only.
// A consumer must re-read authorization and committed state before publishing.
export async function listenLive(pool: Pool, onChange: (id: string) => void, onLost: () => void) {
  const db = await pool.connect();
  const holders = new Map<string, () => void>();
  let ended = false;
  function shutdown(unexpected: boolean) {
    if (ended) return;
    ended = true;
    db.off("notification", notify);
    db.off("error", lost);
    db.off("end", lost);
    for (const abort of holders.values()) abort();
    holders.clear();
    db.release(true);
    if (unexpected) onLost();
  }
  function lost() {
    shutdown(true);
  }
  function notify({ channel, payload }: { channel: string; payload?: string }) {
    const id = IdSchema.safeParse(payload);
    if (!id.success || ended) return;
    if (channel === "a_stop") holders.get(id.data)?.();
    if (channel === "a_live") onChange(id.data);
  }
  db.on("error", lost);
  db.on("end", lost);
  db.on("notification", notify);
  try {
    await db.query("LISTEN a_stop");
    await db.query("LISTEN a_live");
  } catch (e) {
    shutdown(false);
    throw e;
  }
  return {
    watch(run: string, abort: () => void) {
      if (ended || holders.has(run)) throw Error("暂停领取，请先恢复停止通道");
      holders.set(run, abort);
      return () => {
        if (holders.get(run) === abort) holders.delete(run);
      };
    },
    close: () => shutdown(false),
  };
}
