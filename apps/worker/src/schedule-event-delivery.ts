import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "@rakazo/db";
export async function runEventDelivery(
  pool: Pool,
  org: string,
  signal: AbortSignal,
  warn: () => void,
) {
  while (!signal.aborted) {
    try {
      await pool.query(
        `WITH tenant AS MATERIALIZED (SELECT set_config('app.org_id',$1,true)) SELECT torchling_planner.deliver_due_events() FROM tenant`,
        [org],
      );
    } catch {
      warn();
    }
    try {
      await delay(15000, undefined, { signal });
    } catch (e) {
      if (!signal.aborted) throw e;
    }
  }
}
