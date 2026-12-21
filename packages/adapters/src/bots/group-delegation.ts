import { createHash } from "node:crypto";
import {
  lockSpaceGroup,
  settleGroupChild,
  THREAD_LOCK_TRANSACTION_OPTIONS,
  withTransactionRetry,
} from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { RunContext } from "../runs/assembly/run-context.js";
import type { ExecutorDeps } from "../runs/executor/executor-deps.js";
import { wakeRun } from "../runs/wakeups/wake-run.js";

export { evaluateStagnationGuard, hasDelegationCycle } from "@rakazo/db";
export { delegateGroupTasks } from "./group-handoff.js";

type Run = { id: string; spaceId: string; botId: string; threadId: string };
type Outcome = { status: "done" | "failed"; text: string; workspaceDigest?: string };

export async function settleGroupDelegationItem(
  deps: Pick<ExecutorDeps, "prisma" | "jobs" | "events">,
  run: Run,
  groupId: string,
  outcome: Outcome,
) {
  const committed = await withTransactionRetry(() =>
    deps.prisma.$transaction(async (tx) => {
      await lockSpaceGroup(tx, run, groupId);
      const [thread] = await tx.$queryRaw<
        { id: string }[]
      >`SELECT t.id FROM threads t JOIN chat_groups g ON g.id=t."groupId"
    JOIN runs r ON r."threadId"=t.id
    WHERE g.id=${groupId} AND g."spaceId"=${run.spaceId} AND g."archivedAt" IS NULL
    AND t.id=${run.threadId} AND r.id=${run.id} AND r."botId"=${run.botId}
    AND r.status=${outcome.status === "done" ? "completed" : "failed"} FOR UPDATE OF t`;
      if (!thread) return;
      return settleGroupChild(tx, { ...run, groupId }, outcome);
    }, THREAD_LOCK_TRANSACTION_OPTIONS),
  );
  if (!committed) return;
  await Promise.all(committed.runIds.map((id) => wakeRun(deps.jobs, id)));
  await deps.events.notify(committed.threadId, committed.eventSeq);
  return committed;
}

/** Successful writes and persisted artifacts are evidence. A tool invocation or dirty flag alone is not. */
async function workspaceDigest(ctx: RunContext) {
  const { deps, run, runId } = ctx;
  const artifacts = await deps.prisma.artifact.findMany({
    where: { spaceId: run.spaceId, runId },
    select: { hash: true },
    orderBy: { hash: "asc" },
  });
  const writes = await deps.prisma.event.findMany({
    where: {
      spaceId: run.spaceId,
      threadId: run.threadId,
      runId,
      type: "computer.command",
      AND: [
        { payload: { path: ["kind"], equals: "write_file" } },
        { payload: { path: ["exitCode"], equals: 0 } },
      ],
    },
    select: { payload: true },
    orderBy: { seq: "asc" },
  });
  const files = ctx.script?.flatMap((turn) => turn.files ?? []) ?? [];
  if (!artifacts.length && !writes.length && !files.length) return;
  return createHash("sha256")
    .update(JSON.stringify([artifacts, writes, files]))
    .digest("hex");
}

export async function finishGroupDelegation(
  ctx: RunContext,
  status: Outcome["status"],
  text: string,
) {
  const { run, thread, deps } = ctx;
  if (!thread.groupId || run.trigger !== "follow_up" || !run.sourceMessageId || ctx.state.handedOff)
    return;
  try {
    await settleGroupDelegationItem(deps, run, thread.groupId, {
      status,
      text,
      workspaceDigest: await workspaceDigest(ctx),
    });
  } catch (error) {
    // The terminal transition has committed. Never turn a notification error into a second finalization.
    getLogger().error("group delegation settlement failed", error, { "run.id": run.id });
  }
}
