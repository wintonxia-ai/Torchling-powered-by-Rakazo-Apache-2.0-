import type { RecallAndStopState, Ref, StoppedBranch } from "@rakazo/contracts/stage-a";
import { RecallAndStopStateSchema } from "@rakazo/contracts/stage-a";

export interface Branch {
  runId: string;
  phase: "queued" | "running" | "approval" | "offline" | "completed" | "cancelled" | "exited";
  receipts: readonly Ref[];
  irreversible?: boolean;
  exitProof?: readonly Ref[];
  locksReleased?: boolean;
}
export function disposition(
  dispositionId: string,
  branches: readonly Branch[],
): RecallAndStopState {
  if (!branches.length || new Set(branches.map((b) => b.runId)).size !== branches.length)
    throw Error("无法核对任务分支");
  const receipts = [...new Map(branches.flatMap((b) => b.receipts).map((r) => [r.id, r])).values()];
  const stoppedBranches: StoppedBranch[] = [],
    pendingRuns: string[] = [];
  let uncertain = false;
  for (const b of branches) {
    if (b.phase === "completed" || b.phase === "cancelled" || b.phase === "queued") continue;
    if (b.phase === "exited" && b.exitProof?.length && b.locksReleased) {
      stoppedBranches.push({ runId: b.runId, exitProof: b.exitProof, locksReleased: true });
    } else {
      pendingRuns.push(b.runId);
      uncertain ||= b.phase === "offline" || b.phase === "exited";
    }
  }
  const parts = { dispositionId, receipts, stoppedBranches, pendingRuns };
  if (pendingRuns.length)
    return RecallAndStopStateSchema.parse({
      ...parts,
      state: uncertain ? "reconciling" : "stopping",
    });
  if (stoppedBranches.length)
    return RecallAndStopStateSchema.parse({
      ...parts,
      state: "stopped",
      locksReleased: true,
      retained: receipts,
      exitProof: stoppedBranches.flatMap((b) => b.exitProof),
    });
  if (receipts.length || branches.some((b) => b.phase === "completed"))
    return RecallAndStopStateSchema.parse({
      state: "completed",
      dispositionId,
      receipts,
      irreversible: branches.some((b) => b.irreversible),
    });
  return RecallAndStopStateSchema.parse({
    state: "queuedCancelled",
    dispositionId,
    neverStarted: true,
  });
}

// Only the holder can attest to exit. Losing the connection is never exit evidence.
export class Interrupts {
  private readonly running = new Map<string, AbortController>();
  hold(run: string, signal: AbortSignal) {
    if (this.running.has(run)) throw Error("本轮已经启动");
    const controller = new AbortController();
    this.running.set(run, controller);
    return {
      signal: AbortSignal.any([signal, controller.signal]),
      release: () => {
        if (this.running.get(run) === controller) this.running.delete(run);
      },
    };
  }
  interrupt(run: string) {
    const holder = this.running.get(run);
    holder?.abort();
    return Boolean(holder);
  }
}
