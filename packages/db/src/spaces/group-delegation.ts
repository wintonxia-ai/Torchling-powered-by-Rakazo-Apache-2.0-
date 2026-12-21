import { createHash, randomUUID } from "node:crypto";
import type { Group } from "@rakazo/contracts";
import type { Prisma, PrismaClient } from "../database/client.js";
import { IsolationError } from "../database/scope.js";
import { appendEventInTransaction } from "../threads/events.js";
import { createThreadMessageInTransaction } from "../threads/messages.js";

type Tx = Prisma.TransactionClient;
type Scope = { spaceId: string; groupId: string };
type PauseRow = {
  group_id: string;
  pause_reason: "no_progress";
  stagnation_count: number;
  paused_at: Date;
};
type Batch = {
  batch_id: string;
  caller_run_id: string;
  caller_bot_id: string;
  user_id: string;
  expected_count: number;
  settled_count: number;
  hop: number;
};
type Item = {
  callee_bot_id: string;
  status: string;
  output_hash: string;
  workspace_digest: string | null;
};
type Edge = { caller: string; callee: string };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

// Keep the same pg connection as the group lock, history writes and queued Runs.
// Resolve the organization from the authorized space, never from a tool argument.
async function bindScope(tx: Tx, spaceId: string) {
  const [scope] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT set_config('app.org_id',"organizationId",true) AS id,
 set_config('app.space_id',${spaceId},true) FROM public.spaces WHERE id=${spaceId}`;
  if (!scope?.id) throw new IsolationError();
  return scope.id;
}

export async function groupPauseStates(
  prisma: PrismaClient,
  spaceId: string,
  org: string,
  ids: string[],
) {
  const states = new Map<string, Group["pauseState"]>();
  if (!ids.length) return states;
  const rows = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT set_config('app.org_id',${org},true),set_config('app.space_id',${spaceId},true)`;
    return tx.$queryRaw<PauseRow[]>`SELECT group_id,pause_reason,stagnation_count,paused_at
   FROM torchling_governance.a_group_stagnation_state
   WHERE org_id=${org} AND space_id=${spaceId} AND group_id=ANY(${ids}::text[]) AND pause_reason IS NOT NULL`;
  });
  for (const row of rows)
    states.set(row.group_id, {
      pauseReason: row.pause_reason,
      stagnationCount: row.stagnation_count,
      pausedAt: row.paused_at.toISOString(),
    });
  return states;
}

export function hasDelegationCycle(
  edges: readonly Edge[],
  caller: string,
  targets: readonly string[],
) {
  const graph = new Map<string, string[]>();
  for (const edge of edges) {
    const next = graph.get(edge.caller) ?? [];
    next.push(edge.callee);
    graph.set(edge.caller, next);
  }
  const seen = new Set<string>();
  const stack = [...targets];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === caller) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    stack.push(...(graph.get(node) ?? []));
  }
  return false;
}

/** Caller holds the group lock before taking the thread lock. No edge is published before validation. */
export async function openGroupBatch(
  tx: Tx,
  scope: Scope & { botId: string; id: string; userId: string },
  targets: string[],
  hop: number,
) {
  const { spaceId, groupId, botId } = scope;
  const org = await bindScope(tx, spaceId);
  await tx.$executeRaw`INSERT INTO torchling_governance.a_group_stagnation_state(org_id,space_id,group_id)
  VALUES (${org},${spaceId},${groupId}) ON CONFLICT DO NOTHING`;
  const [state] = await tx.$queryRaw<{ pause_reason: string | null }[]>`SELECT pause_reason
  FROM torchling_governance.a_group_stagnation_state
  WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} FOR UPDATE`;
  if (!state) throw new IsolationError();
  if (state.pause_reason) return { error: "group paused: no_progress" } as const;
  const edges = await tx.$queryRaw<
    Edge[]
  >`SELECT b.caller_bot_id AS caller,i.callee_bot_id AS callee
  FROM torchling_governance.a_group_delegation_items i
  JOIN torchling_governance.a_group_delegation_batches b USING(org_id,space_id,group_id,batch_id)
  JOIN public.runs child ON child.id=i.child_run_id AND child.status<>'cancelled'
  JOIN public.runs parent ON parent.id=b.caller_run_id AND parent.status<>'cancelled'
  WHERE i.org_id=${org} AND i.space_id=${spaceId} AND i.group_id=${groupId} AND i.status='open'`;
  if (hasDelegationCycle(edges, botId, targets))
    return { error: "group delegation cycle" } as const;
  const batchId = randomUUID();
  await tx.$executeRaw`INSERT INTO torchling_governance.a_group_delegation_batches
  (org_id,space_id,group_id,batch_id,caller_bot_id,caller_run_id,user_id,expected_count,hop)
  VALUES(${org},${spaceId},${groupId},${batchId},${botId},${scope.id},${scope.userId},${targets.length},${hop})`;
  return { org, batchId, spaceId, groupId };
}

export async function recordGroupChild(
  tx: Tx,
  batch: Scope & { org: string; batchId: string },
  callee: string,
  runId: string,
) {
  await tx.$executeRaw`INSERT INTO torchling_governance.a_group_delegation_items
 (org_id,space_id,group_id,batch_id,callee_bot_id,child_run_id)
 VALUES(${batch.org},${batch.spaceId},${batch.groupId},${batch.batchId},${callee},${runId})`;
}

/** One sample per whole batch. Sort by member, never arrival order. A changed output begins a new streak. */
export function evaluateStagnationGuard(
  previous: { last_progress_hash: string | null; stagnation_count: number },
  items: readonly Item[],
) {
  const progressHash = hash(
    JSON.stringify(
      items.map((i) => [i.callee_bot_id, i.status, i.output_hash, i.workspace_digest]),
    ),
  );
  const count = items.some((i) => i.workspace_digest)
    ? 0
    : previous.last_progress_hash === progressHash
      ? Math.min(previous.stagnation_count + 1, 3)
      : 1;
  return { progressHash, count, paused: count >= 3 };
}

type Channel = Scope & { org: string; threadId: string };

async function queueSummary(tx: Tx, channel: Channel, batch: Batch) {
  const { org, spaceId, groupId, threadId } = channel;
  const { caller_bot_id: botId, user_id: userId, batch_id: batchId } = batch;
  // A paused batch can outlive a membership. Do not revive access on resume.
  const [eligible] = await tx.$queryRaw<{ id: string }[]>`
  SELECT r.id FROM public.runs r
  JOIN public.space_members m ON m."spaceId"=r."spaceId" AND m."userId"=r."userId"
  JOIN public.chat_group_members gm ON gm."groupId"=${groupId} AND gm."botId"=r."botId"
  JOIN public.bots b ON b.id=gm."botId" AND b."archivedAt" IS NULL
  WHERE r.id=${batch.caller_run_id} AND r."botId"=${botId} AND r."spaceId"=${spaceId}
    AND r."userId"=${userId} AND r.status<>'cancelled'`;
  if (!eligible) {
    await tx.$executeRaw`UPDATE torchling_governance.a_group_delegation_items SET status='cancelled'
     WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND batch_id=${batchId}`;
    return;
  }
  const [sender] = await tx.$queryRaw<{ callee_bot_id: string; failures: number }[]>`
  SELECT callee_bot_id, (count(*) FILTER (WHERE status <> 'done') OVER ())::int AS failures
  FROM torchling_governance.a_group_delegation_items
  WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND batch_id=${batchId}
  ORDER BY settled_at DESC, callee_bot_id LIMIT 1`;
  if (!sender) throw new IsolationError();
  const text = `已收到 ${batch.expected_count} 份回执，其中 ${sender.failures} 份未完成。请根据群内结果汇总进展和待解决的问题。`;
  const message = await createThreadMessageInTransaction(tx, {
    threadId,
    role: "bot",
    botId: sender.callee_bot_id,
    clientNonce: `group-result:${batchId}`,
    blocks: [
      {
        kind: "handoff",
        routeKind: "result",
        fromBotId: sender.callee_bot_id,
        toBotId: botId,
        text,
        hop: batch.hop,
      },
    ],
  });
  const task = await tx.task.create({
    data: { spaceId, threadId, botId, userId, prompt: text, status: "queued" },
  });
  const summary = await tx.run.create({
    data: {
      spaceId,
      threadId,
      botId,
      userId,
      taskId: task.id,
      status: "queued",
      trigger: "follow_up",
      sourceMessageId: message.id,
    },
  });
  await tx.$executeRaw`UPDATE torchling_governance.a_group_delegation_batches SET summary_run_id=${summary.id}
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND batch_id=${batchId}`;
  // B handing A's work to C does not complete A→B. Only B's eventual summary can close that edge.
  await tx.$executeRaw`UPDATE torchling_governance.a_group_delegation_items SET child_run_id=${summary.id}
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND child_run_id=${batch.caller_run_id} AND status='open'`;
  await appendEventInTransaction(tx, {
    spaceId,
    threadId,
    botId: sender.callee_bot_id,
    type: "group.handoff",
    payload: {
      routeKind: "result",
      settled: true,
      messageId: message.id,
      fromBotId: sender.callee_bot_id,
      toBotId: botId,
      text,
    },
  });
  return summary.id;
}

async function groupUpdated(tx: Tx, channel: Channel, botId: string, runIds: string[]) {
  const { groupId, spaceId, threadId } = channel;
  await tx.chatGroup.update({ where: { id: groupId }, data: { updatedAt: new Date() } });
  const event = await appendEventInTransaction(tx, {
    spaceId,
    threadId,
    botId,
    type: "group.updated",
    payload: { groupId },
  });
  return { runIds, threadId, eventSeq: event.seq };
}

export async function settleGroupChild(
  tx: Tx,
  scope: Scope & { threadId: string; botId: string; id: string },
  outcome: { status: "done" | "failed"; text: string; workspaceDigest?: string },
) {
  const { spaceId, groupId, threadId, botId } = scope;
  const org = await bindScope(tx, spaceId);
  const channel = { org, spaceId, groupId, threadId };
  const [batch] = await tx.$queryRaw<
    Batch[]
  >`SELECT b.* FROM torchling_governance.a_group_delegation_batches b
 JOIN torchling_governance.a_group_delegation_items i USING(org_id,space_id,group_id,batch_id)
 WHERE b.org_id=${org} AND b.space_id=${spaceId} AND b.group_id=${groupId} AND i.child_run_id=${scope.id}
 AND i.callee_bot_id=${botId} AND i.status='open' FOR UPDATE OF b,i`;
  if (!batch) return;
  const batchId = batch.batch_id;
  const output = hash(outcome.text.normalize("NFKC").trim().replace(/\s+/gu, " "));
  await tx.$executeRaw`UPDATE torchling_governance.a_group_delegation_items
 SET status=${outcome.status}, output_hash=${output}, workspace_digest=${outcome.workspaceDigest || null}, settled_at=clock_timestamp()
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND child_run_id=${scope.id} AND status='open'`;
  const [updated] = await tx.$queryRaw<
    Batch[]
  >`UPDATE torchling_governance.a_group_delegation_batches
 SET settled_count=settled_count+1, settled_at=CASE WHEN settled_count+1=expected_count THEN clock_timestamp() END
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND batch_id=${batchId}
 AND settled_count<expected_count RETURNING *`;
  if (!updated) throw new IsolationError();
  if (updated.settled_count !== updated.expected_count) return;
  const [state] = await tx.$queryRaw<
    { last_progress_hash: string | null; stagnation_count: number; pause_reason: string | null }[]
  >`
 SELECT last_progress_hash,stagnation_count,pause_reason FROM torchling_governance.a_group_stagnation_state
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} FOR UPDATE`;
  if (!state) throw new IsolationError();
  if (state.pause_reason) return;
  const items = await tx.$queryRaw<
    Item[]
  >`SELECT callee_bot_id,status,output_hash,workspace_digest FROM torchling_governance.a_group_delegation_items
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND batch_id=${batchId} ORDER BY callee_bot_id`;
  const { progressHash, count, paused } = evaluateStagnationGuard(state, items);
  await tx.$executeRaw`UPDATE torchling_governance.a_group_stagnation_state
 SET last_progress_hash=${progressHash},stagnation_count=${count}::int,
 pause_reason=CASE WHEN ${paused} THEN 'no_progress' END,paused_at=CASE WHEN ${paused} THEN clock_timestamp() END
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId}`;
  const summary = paused ? undefined : await queueSummary(tx, channel, updated);
  return groupUpdated(tx, channel, botId, summary ? [summary] : []);
}

export async function clearGroupPause(tx: Tx, scope: Scope & { threadId: string }, botId: string) {
  const { spaceId, groupId } = scope;
  const org = await bindScope(tx, spaceId);
  const channel = { ...scope, org };
  const cleared = await tx.$executeRaw`UPDATE torchling_governance.a_group_stagnation_state SET
 pause_reason=NULL,paused_at=NULL,stagnation_count=0,last_progress_hash=NULL
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND pause_reason='no_progress'`;
  if (!cleared) return;
  const deferred = await tx.$queryRaw<
    Batch[]
  >`SELECT * FROM torchling_governance.a_group_delegation_batches b
 WHERE org_id=${org} AND space_id=${spaceId} AND group_id=${groupId} AND settled_at IS NOT NULL AND summary_run_id IS NULL
 AND NOT EXISTS (SELECT 1 FROM torchling_governance.a_group_delegation_items i
 WHERE (i.org_id,i.space_id,i.group_id,i.batch_id)=(b.org_id,b.space_id,b.group_id,b.batch_id) AND i.status='cancelled')
 ORDER BY created_at FOR UPDATE`;
  const runIds: string[] = [];
  for (const batch of deferred) {
    const summary = await queueSummary(tx, channel, batch);
    if (summary) runIds.push(summary);
  }
  return groupUpdated(tx, channel, botId, runIds);
}
