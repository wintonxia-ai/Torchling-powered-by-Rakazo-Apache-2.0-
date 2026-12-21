import type { AgentRunRequest } from "@rakazo/adapter-kit";
import type { PrismaClient, Run, Thread } from "@rakazo/db";
import { companyWorkspaceOrg, runAsTenant } from "@rakazo/db";
import { resolveRuntimeModel } from "../pi/pi-runtime-models.js";
import { omittedMessages, rollingText, threadTopics, topicWindow } from "./torchling-topics.js";

type Sample = {
  provider: string;
  model: string;
  inputTokens: number | null;
  totalTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
};
type Model = AgentRunRequest["model"];

export function atPressure(model: Model, sample: Sample | null) {
  if (!sample || model.provider !== sample.provider || model.id !== sample.model) return false;
  const used =
    (sample.inputTokens ?? 0) + (sample.cacheReadTokens ?? 0) + (sample.cacheWriteTokens ?? 0);
  if (!Number.isSafeInteger(used) || used <= 0 || used > (sample.totalTokens ?? 0)) return false;
  const selected = resolveRuntimeModel(model).model;
  const total = model.contextWindow ?? selected?.contextWindow;
  if (!total) return false;
  const reserve = topicWindow.resolveCompletionMaxTokens(
    selected?.maxTokens,
    model.maxTokens,
    undefined,
    selected?.reasoning ?? false,
    total,
    selected ? topicWindow.operatorMaxTokens(selected) : undefined,
  );
  return topicWindow.windowUsage(total, reserve, used).compress;
}

// Extract from authorized text only. No message-count trigger or extra model
// call for retrieval. Preserve the latest turn in full and never modify messages.
export function rollingPrefix(
  turns: ReturnType<typeof threadTopics>,
  previous: string | null,
  source: string,
) {
  if (turns.length < 2 || turns.at(-1)?.id !== source) return;
  const earlier = turns.slice(0, -1);
  const through = earlier.at(-1)?.ids.at(-1);
  if (!through || earlier.some((t) => t.state === "excluded" || !t.answer)) return;
  const text = [previous, ...earlier.map((t) => rollingText(t.prompt, t.answer))]
    .filter(Boolean)
    .join("\n");
  const original = [previous, ...earlier.flatMap((t) => [t.prompt, t.answer])].join("\n");
  if (
    !text.trim() ||
    text.length > 4000 ||
    topicWindow.estimateTokens(text) + 80 >= topicWindow.estimateTokens(original)
  )
    return;
  return { through, text };
}

export async function hasThreadPressure(db: PrismaClient, run: Run, thread: Thread, model: Model) {
  const org = companyWorkspaceOrg();
  const { spaceId, userId, botId, sourceMessageId } = run;
  if (
    !org ||
    !sourceMessageId ||
    thread.id !== run.threadId ||
    thread.spaceId !== spaceId ||
    thread.userId !== userId ||
    thread.botId !== botId ||
    thread.groupId ||
    thread.externalConversationId ||
    thread.helperBotId
  )
    return;
  return runAsTenant({ userId, spaceId }, async () => {
    const sample = await db.usageRecord.findFirst({
      where: {
        spaceId,
        userId,
        botId,
        runId: run.id,
        operationKind: "answer",
        usageSource: "provider-reported-via-pi",
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        model: true,
        provider: true,
        inputTokens: true,
        totalTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
      },
    });
    return atPressure(model, sample);
  });
}

export async function persistThreadPressure(
  db: PrismaClient,
  tenant: { spaceId: string; userId: string },
  threadId: string,
  pressure: { runId: string; generation: number },
  resolve: (s: { userId: string; spaceId: string; botId: string }) => Promise<Model>,
) {
  const org = companyWorkspaceOrg();
  if (!org) return;
  const { userId, spaceId } = tenant;
  const run = await db.run.findFirst({
    where: { id: pressure.runId, threadId, userId, spaceId, status: "completed", trigger: "user" },
  });
  if (!run?.sourceMessageId) return;
  const { botId, sourceMessageId } = run;
  const thread = await db.thread.findFirst({
    where: {
      id: threadId,
      userId,
      spaceId,
      botId,
      groupId: null,
      externalConversationId: null,
      helperBotId: null,
      historyCompactionGeneration: pressure.generation,
    },
  });
  if (!thread) return;
  const model = await resolve({ userId, spaceId, botId });
  if (!(await hasThreadPressure(db, run, thread, model))) return;
  await runAsTenant({ userId, spaceId }, async () => {
    const key = {
      id: thread.id,
      userId,
      spaceId,
      botId,
      groupId: null,
      externalConversationId: null,
      helperBotId: null,
      historyCompactionGeneration: thread.historyCompactionGeneration,
      historyCompactedUpToSeq: thread.historyCompactedUpToSeq,
      bot: { userId, archivedAt: null, spaceId },
      space: {
        organizationId: org,
        pausedAt: null,
        deletingAt: null,
        memberships: { some: { userId, organizationId: org } },
      },
    };
    const snapshot = await db.thread.findFirst({
      where: key,
      select: { nextMessageSeq: true, historyCompactionSummary: true },
    });
    if (
      !snapshot ||
      (!snapshot.historyCompactionSummary && thread.historyCompactedUpToSeq !== null)
    )
      return;
    const denied = await omittedMessages(db, thread.id, userId, botId);
    const rows = await db.message.findMany({
      where: {
        threadId: thread.id,
        role: { in: ["user", "bot"] },
        seq: { gt: thread.historyCompactedUpToSeq ?? -1 },
      },
      orderBy: { seq: "asc" },
      select: {
        id: true,
        seq: true,
        role: true,
        blocks: true,
        createdAt: true,
        replyToMessageId: true,
        toolHistory: true,
      },
    });
    const projected = topicWindow(
      rows,
      denied,
      snapshot.historyCompactionSummary,
      thread.historyCompactedUpToSeq,
    );
    const prefix = rollingPrefix(
      threadTopics(projected, new Set()),
      snapshot.historyCompactionSummary,
      sourceMessageId,
    );
    if (!prefix) return;
    const cursor = projected.find((m) => m.id === prefix.through)?.seq;
    if (cursor === undefined) return;
    await db.$transaction(async (tx) => {
      const [bound] = await tx.$queryRaw<{ org: string }[]>`
       SELECT set_config('app.org_id',${org},true) AS org
       WHERE current_setting('app.space_id',true)=${spaceId} AND current_setting('app.user_id',true)=${userId}
       AND current_setting('app.rls_bypass',true)='off'
       AND coalesce(nullif(current_setting('app.org_id',true),''),${org}::text)=${org}`;
      if (bound?.org !== org) return;
      const active = await tx.$queryRaw<{ ok: number }[]>`
       SELECT 1 AS ok FROM public.member m JOIN public."user" u ON u.id=m."userId"
       JOIN public.runs r ON r.id=${run.id} AND r."userId"=u.id AND r."threadId"=${thread.id}
       WHERE m."organizationId"=${org} AND u.id=${userId} AND u."deactivatedAt" IS NULL
       AND m.role IN ('member','admin','owner') AND r.status='completed'
       AND (SELECT kind FROM torchling_governance.a_event e WHERE e.org=${org} AND e.space_id=${spaceId}
       AND e.recipient_ref=${userId} AND e.stream_id='access:execution:'||${userId} ORDER BY seq DESC LIMIT 1)
       IS DISTINCT FROM 'execution-revoked'`;
      if (active.length !== 1) return;
      // The exclusion ledger advances generation in the same transaction as an edit.
      await tx.thread.updateMany({
        where: { ...key, nextMessageSeq: snapshot.nextMessageSeq },
        data: {
          historyCompactedUpToSeq: cursor,
          historyCompactionSummary: prefix.text,
          historyCompactionGeneration: { increment: 1 },
          historyCompactionRetryAfterSeq: null,
        },
      });
    });
  });
}
