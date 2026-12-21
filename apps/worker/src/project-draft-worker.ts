import { abortableDelay } from "@rakazo/core";
import type { Pool } from "@rakazo/db";
import { consumeDraft } from "@rakazo/db/torchling-bot-drafts";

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
    await abortableDelay(1000, signal);
  }
}
