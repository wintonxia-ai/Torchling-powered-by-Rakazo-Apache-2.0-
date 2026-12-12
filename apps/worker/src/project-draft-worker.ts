import { setTimeout as sleep } from "node:timers/promises";
import type { Pool } from "@rakazo/db";
import { consumeDraft } from "../../../yansheng/governance/bot-drafts.js";

export async function runDraftWorker(
  pool: Pool,
  signal: AbortSignal,
  onError: (error: unknown) => void,
) {
  while (!signal.aborted) {
    try {
      if (await consumeDraft(pool)) continue;
    } catch (error) {
      onError(error);
    }
    try {
      await sleep(1000, undefined, { signal });
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }
}
