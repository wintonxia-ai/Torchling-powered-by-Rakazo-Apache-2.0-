import type { Scope } from "@rakazo/contracts/stage-a";
import { bindScope } from "@rakazo/db/stage-a";
import type { Context, Order, ReviewBlock } from "../model.js";

type Run = {
  pinned: boolean;
  current: boolean;
  started: Date | null;
  finished: Date | null;
  phase: string | null;
  revision: string | null;
  digest: string | null;
};

export function projectDispatch(block: ReviewBlock | null, run?: Run) {
  if (block) return { execState: block };
  if (!run) return { execState: "unverified" };
  if (!run.started) return { execState: run.pinned ? "unverified" : "not_dispatched" };
  if (run.phase === "dispatch-failed") return { execState: "failed" };
  if (!run.finished) return { execState: run.current ? "running" : "unverified" };
  if (run.phase === "dispatch-completed" && run.pinned && run.digest && run.revision) {
    return {
      execState: "completed",
      executionReceipt: { at: run.finished, revision: run.revision, digest: run.digest },
    };
  }
  return { execState: "unverified" };
}

export async function dispatchState(
  ctx: Context,
  row: Order,
  block: ReviewBlock | null,
  enabled: boolean,
) {
  if (block || !enabled || row.creator_id !== ctx.userId) return projectDispatch(block);
  const s: Scope = {
    orgId: ctx.org,
    userId: ctx.userId,
    spaceId: ctx.spaceId,
    threadId: row.id,
    botId: row.lead_bot_id,
    channel: "workflow",
  };
  await bindScope(ctx.tx, s);
  // A lock or a usage record alone does not prove a completed response. Match
  // the terminal receipt to the newest start, even if an older reply arrived later.
  const result = await ctx.tx.query<Run>(
    `WITH begun AS (
      SELECT operation_id,occurred_at FROM torchling_governance.a_event
      WHERE org=$1 AND space_id=$2 AND actor=$3 AND stream_id=$4 AND kind='dispatch-started'
      ORDER BY seq DESC LIMIT 1
    )
    SELECT b.occurred_at AS started,b.occurred_at > now()-interval '90 seconds' AS current,
      e.kind AS phase,e.occurred_at AS finished,e.rev_after::text AS revision,e.digest,
      EXISTS(SELECT 1 FROM torchling_governance.a_context_pin p
        WHERE p.org=$1 AND p.space_id=$2 AND p.subject_id=$3 AND p.work_id=$4
        AND p.bot_id=$5 AND (b.operation_id IS NULL OR p.dispatch_id=b.operation_id)) AS pinned
    FROM (SELECT 1) seed LEFT JOIN begun b ON true
    LEFT JOIN torchling_governance.a_event e ON e.org=$1 AND e.space_id=$2 AND e.actor=$3
      AND e.stream_id=$4 AND e.operation_id=b.operation_id AND e.kind IN ('dispatch-completed','dispatch-failed')
    ORDER BY e.seq DESC LIMIT 1`,
    [ctx.org, ctx.spaceId, ctx.userId, row.id, row.lead_bot_id],
  );
  return projectDispatch(block, result.rows[0]);
}
