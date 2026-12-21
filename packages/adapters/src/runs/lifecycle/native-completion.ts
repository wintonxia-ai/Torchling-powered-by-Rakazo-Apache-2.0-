import type { FinalizeRunInput } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { ExecutorDeps } from "../executor/executor-deps.js";

export async function notifyNativeCompletion(
  callback: NonNullable<ExecutorDeps["onNativeRunCompleted"]>,
  input: FinalizeRunInput,
) {
  if (input.outcome !== "completed") return;
  const { runId, taskId, spaceId, threadId, botId, attemptId, leaseFence } = input;
  // Do not expose a reply, tool transcript, database error or lease owner to logs.
  async function notify() {
    try {
      await callback({ runId, taskId, spaceId, threadId, botId, attemptId, leaseFence });
    } catch {
      throw new Error("Native completion callback failed");
    }
  }
  await bestEffort("native run completion", notify());
}
