import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { ExecutionContext } from "@rakazo/contracts/stage-a";
import type { PrismaClient } from "@rakazo/db";
import { runAsTenant } from "@rakazo/db";

type Writer = NonNullable<AgentRunRequest["onUsage"]>;
type Reader = Pick<PrismaClient, "usageRecord">;
const readers = new WeakMap<Writer, Reader>();
export function usageWriter(prisma: Reader, write: Writer) {
  readers.set(write, prisma);
  return write;
}

// Both the reservation and the authorized Pi turn receive the same selected
// execution context. Neither a previous fence nor a model argument can supply evidence.
export type Dispatch = {
  transports: number;
  error?: boolean;
  callId?: string;
  duplicate?: boolean;
};
const attempts = new WeakMap<
  ExecutionContext,
  { calls: Dispatch[]; reader?: Reader; replayPause?: true }
>();
// Only Pi can attest that an authorized sequential replay stopped at the next
// approval before starting a model call. Missing telemetry alone proves nothing.
export function recordReplayPause(ctx: ExecutionContext, writer?: Writer) {
  const reader = writer && readers.get(writer);
  if (reader && !attempts.has(ctx)) attempts.set(ctx, { calls: [], reader, replayPause: true });
}
export function beginDispatch(ctx: ExecutionContext, writer?: Writer) {
  const attempt = attempts.get(ctx) ?? { calls: [], reader: writer && readers.get(writer) };
  attempts.set(ctx, attempt);
  const call: Dispatch = { transports: 0 };
  attempt.calls.push(call);
  return call;
}
const replayAnswers = new WeakSet<ExecutionContext>();
export function recordReplayAnswer(ctx: ExecutionContext) {
  const attempt = attempts.get(ctx);
  const last = attempt?.calls.at(-1);
  if (attempt?.reader && last?.transports === 1 && last.callId && !last.error && !last.duplicate)
    replayAnswers.add(ctx);
}
export function takeReplayAnswer(ctx: ExecutionContext) {
  return replayAnswers.delete(ctx);
}

export function mayHaveDispatched(ctx: ExecutionContext) {
  return attempts.get(ctx)?.calls.some((c) => c.transports > 0);
}

// Re-read the exact call IDs at finish AND verify. Expand the bounded scan by
// only the number of proven local errors. Its overflow sentinel remains intact.
export async function usageEvidence(ctx: ExecutionContext, sent: number, start: number) {
  const attempt = attempts.get(ctx);
  if (!attempt) return;
  const { calls, reader } = attempt;
  if (attempt.replayPause)
    return !calls.length && sent === 0
      ? { local: new Set<string>(), measured: [] as string[], replayPause: true as const }
      : null;
  if (
    calls.some((c) => c.transports > 1 || c.duplicate) ||
    calls.filter((c) => c.transports === 1).length !== sent
  )
    return null;
  if (!reader && calls.length === sent) return;
  const ids = calls.flatMap((c) => (c.callId ? [c.callId] : []));
  if (!reader || new Set(ids).size !== calls.length) return null;
  const { spaceId, userId, botId } = ctx.scope;
  const receipts = await runAsTenant(ctx.scope, () =>
    reader.usageRecord.findMany({
      where: {
        spaceId,
        userId,
        botId,
        runId: ctx.trace.runId,
        createdAt: { gte: new Date(start) },
        callId: { in: ids },
      },
      select: {
        id: true,
        callId: true,
        usageSource: true,
        providerRequestId: true,
        costUsd: true,
        pricingSnapshot: true,
        costSource: true,
        inputTokens: true,
        outputTokens: true,
        totalTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        cacheWrite1hTokens: true,
        reasoningTokens: true,
      },
    }),
  );
  const byCall = new Map(receipts.map((r) => [r.callId, r]));
  if (byCall.size !== calls.length || receipts.length !== calls.length) return null;
  const local = new Set<string>(),
    measured: string[] = [];
  for (const call of calls) {
    const row = byCall.get(call.callId!);
    if (!row) return null;
    if (call.transports === 1) {
      measured.push(row.id);
      continue;
    }
    const snapshot = row.pricingSnapshot;
    const cost =
      snapshot && typeof snapshot === "object" && !Array.isArray(snapshot)
        ? snapshot.costCny
        : undefined;
    if (
      !call.error ||
      row.usageSource !== "pi-normalized" ||
      row.providerRequestId !== null ||
      row.costSource !== null ||
      [
        row.inputTokens,
        row.outputTokens,
        row.totalTokens,
        row.cacheReadTokens,
        row.cacheWriteTokens,
        row.cacheWrite1hTokens,
        row.reasoningTokens,
        row.costUsd,
        cost,
      ].some((n) => n != null && n !== 0)
    )
      return null;
    local.add(row.id);
  }
  return { local, measured };
}
