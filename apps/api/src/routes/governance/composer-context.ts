import {
  formatTopicSummary,
  resolveRuntimeModel,
  threadTopics,
  topicWindow,
} from "@rakazo/adapters";
import type { Pool, PrismaClient } from "@rakazo/db";
import { contentEncryptionOf, runAsTenant } from "@rakazo/db";
import { z } from "zod";
import { content } from "../torchling-work/storage.js";
import type { WorkbenchRuntime } from "../torchling-workbench/index.js";
import { compactInstructions } from "./composer.prompt.js";

export type Scope = { userId: string; spaceId: string; botId: string };
export type Channel = "thread" | "supervision" | "service";
type Turn = { id: string; prompt: string; answer: string };
type UsageSample = {
  model: string;
  provider: string;
  at: string;
  promptTokens: number;
  totalTokens: number;
};
type Mark = {
  usage?: UsageSample | null;
  source?: "manual" | "auto" | null;
  epoch?: string | null;
  authEpoch?: string;
  revision?: string;
  topicSources?: Record<string, "manual" | "auto">;
  at: string | null;
  summary: string | null;
  through: string | null;
  excluded: string[];
  turns?: Turn[];
};
export type Command = (action: Record<string, unknown>) => Promise<unknown>;
type Subject = {
  home: string;
  org: string;
  sid: string;
  scope: Scope;
  channel: Channel;
  conversation: string;
  kind?: string;
};
const DEFAULT_TOPIC = { generation: "0", start_seq: 0 } as const;
function usesDefaultTopicBoundary(kind: string | undefined) {
  return kind === "ai-organization" || kind === "project";
}
const supervised = z.object({
  turns: z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      prompt: z.string(),
      answer: z.string().nullable(),
    }),
  ),
});
export function activeAfter<T extends { id: string }>(rows: T[], mark: Mark) {
  const from = rows.findIndex((t) => t.id === mark.through) + 1;
  return rows.slice(from).filter((t) => !mark.excluded.includes(t.id));
}
export async function assignmentHistory(
  pool: Pool,
  db: PrismaClient,
  subject: Subject,
  mark: Mark,
) {
  const { org, sid, scope, conversation } = subject;
  const result = await runAsTenant({ userId: scope.userId, spaceId: subject.home }, () =>
    pool.query("SELECT torchling_governance.workbench_conversation($1,$2,$3,'history') AS data", [
      org,
      sid,
      conversation,
    ]),
  );
  const turns = activeAfter(supervised.parse(result.rows[0]?.data).turns, mark)
    .filter((t) => t.state === "done" && t.answer)
    .slice(-10);
  return Promise.all(
    turns.map(async (t) => {
      const crypto = content(
        { org, spaceId: scope.spaceId, ring: contentEncryptionOf(db)?.ring },
        "workbench_turns",
        t.id,
      );
      return {
        id: t.id,
        prompt: (await crypto.open("prompt", t.prompt)).slice(0, 2000),
        answer: (await crypto.open("answer", t.answer ?? "")).slice(0, 3000),
      };
    }),
  );
}
export const estimateTokens = topicWindow.estimateTokens;
export function usage(
  maxTokens: number,
  persona: string,
  summary: string,
  turns: Turn[],
  at: string | null,
) {
  const usedTokens =
    estimateTokens(persona) +
    estimateTokens(summary) +
    turns.reduce((n, t) => n + estimateTokens(t.prompt) + estimateTokens(t.answer) + 8, 0);
  const pressure = topicWindow.windowUsage(maxTokens, 0, usedTokens);
  const remainingTokens = Math.max(0, maxTokens - usedTokens);
  return {
    maxTokens,
    threshold: pressure.threshold,
    occupancy: pressure.occupancy,
    compress: pressure.compress,
    usedTokens,
    remainingTokens,
    remainingPercent: Number(((100 * remainingTokens) / maxTokens).toFixed(3)),
    activeTurnCount: turns.length,
    compressedSummaryChars: summary.length,
    lastCompactedAt: summary ? (at ?? null) : null,
    estimated: true,
  };
}
export function measuredUsage(
  base: ReturnType<typeof usage>,
  sample: UsageSample | null | undefined,
  model: { id: string; provider: string },
) {
  const valid =
    sample?.model === model.id &&
    sample.provider === model.provider &&
    sample.promptTokens > 0 &&
    sample.totalTokens >= sample.promptTokens
      ? sample
      : null;
  const usedTokens = valid?.promptTokens ?? base.usedTokens;
  const pressure = topicWindow.windowUsage(base.maxTokens, 0, usedTokens, base.threshold);
  const remainingTokens = Math.max(0, base.maxTokens - usedTokens);
  return {
    ...base,
    occupancy: pressure.occupancy,
    compress: pressure.compress,
    usedTokens,
    remainingTokens,
    remainingPercent: Number(((100 * remainingTokens) / base.maxTokens).toFixed(3)),
    model: model.id,
    provider: model.provider,
    usageSource: valid ? "model_usage" : "estimated",
    estimated: !valid,
    promptTokens: valid?.promptTokens ?? null,
    totalTokens: valid?.totalTokens ?? null,
    measuredAt: valid?.at ?? null,
  };
}
/** Budget only the prefix being replaced. Persona and the newest turn cancel out. */
export function summaryBudget(previous: string, earlier: Turn[]) {
  const text = [previous, ...earlier.flatMap((t) => [t.prompt, t.answer])].join("");
  return Math.min(360, Math.floor(estimateTokens(text) / 5));
}
export function compactParagraph(value: string, budget: number) {
  const clean = value
    .replace(/^\s*(?:会话|对话|历史|滚动|工作|上下文)*(?:摘要|总结)[：:\s]*/u, "")
    .replace(/\s+/gu, " ")
    .trim();
  if (!clean || !budget) return "";
  if (Array.from(clean).length <= budget) return clean;
  // A small model may echo the input. Keep whole distinct clauses, never a cut-off number or identifier.
  const clauses = [
    ...new Set(
      clean
        .split(/(?<=[。！？；!?])\s*|(?<=\.)\s+/u)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  const result: string[] = [];
  let remaining = budget;
  for (const clause of clauses) {
    const length = Array.from(clause).length;
    if (length > remaining) continue;
    result.push(clause);
    remaining -= length;
    if (!remaining) break;
  }
  return result.join("");
}
export function savesHistory(previous: string, earlier: Turn[], next: string) {
  if (next.trim().length === 0 || next.length > 4000) return false;
  const outgoing = formatTopicSummary(next);
  const original = [
    previous && formatTopicSummary(previous),
    ...earlier.flatMap((t) => [t.prompt, t.answer]),
  ].filter(Boolean);
  // Include the escaped wrapper and require spare capacity even under different tokenizers.
  return (
    estimateTokens(outgoing) + 8 < original.reduce((n, s) => n + estimateTokens(s), 0) &&
    Buffer.byteLength(outgoing) * 2 < Buffer.byteLength(original.join(""))
  );
}

export async function composerTopic(
  db: Pick<PrismaClient, "$queryRaw">,
  org: string,
  spaceId: string,
  userId: string,
  threadId: string,
) {
  const [topic] = await db.$queryRaw<
    { generation: string; start_seq: number }[]
  >`SELECT generation::text,start_seq FROM torchling_governance.composer_topic(${org},${spaceId},${userId},${threadId})`;
  if (!topic) throw Error("会话归属无效");
  return topic;
}
export async function contextStatus(
  pool: Pool,
  db: PrismaClient,
  deps: WorkbenchRuntime,
  subject: Subject,
  cmd: Command,
  compact: boolean,
  infer: (text: string, instructions: string) => Promise<string>,
) {
  const { channel, conversation, scope, org } = subject;
  const { spaceId, userId, botId } = scope;
  const load = async () => {
    const mark = (await cmd({ action: "context", channel, conversation })) as Mark;
    const thread =
      channel === "thread"
        ? await db.thread.findFirstOrThrow({
            where: {
              ...(conversation ? { id: conversation } : { isHome: true }),
              ...(compact ? { archivedAt: null } : {}),
              spaceId,
              userId,
              botId,
              groupId: null,
              helperBotId: null,
              externalConversationId: null,
            },
            select: {
              historyCompactedUpToSeq: true,
              historyCompactionGeneration: true,
              historyCompactionSummary: true,
              nextMessageSeq: true,
            },
          })
        : null;
    const topic = thread
      ? usesDefaultTopicBoundary(subject.kind)
        ? { ...DEFAULT_TOPIC }
        : await composerTopic(db, org, spaceId, userId, conversation)
      : null;
    let turns: Turn[] = mark.turns ?? [];
    let summary = thread ? (thread.historyCompactionSummary ?? "") : (mark.summary ?? "");
    const store = (id: string) =>
      content({ org, spaceId, ring: contentEncryptionOf(db)?.ring }, "workbench_turns", id);
    if (thread) {
      const rows = await db.message.findMany({
        where: {
          threadId: conversation,
          role: { in: ["user", "bot"] },
          seq: {
            gte: topic?.start_seq ?? 0,
            ...(summary && thread.historyCompactedUpToSeq != null
              ? { gt: thread.historyCompactedUpToSeq }
              : {}),
          },
        },
        orderBy: { seq: "desc" },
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
        new Set(mark.excluded),
        summary,
        thread.historyCompactedUpToSeq,
      );
      const byId = new Map(projected.map((m) => [m.id, String(m.seq)]));
      turns = threadTopics(projected.reverse(), new Set()).map((frame) => {
        const id = byId.get(frame.ids.at(-1) ?? frame.id);
        if (!id) throw Error("无法确定上下文边界");
        return { id, prompt: frame.prompt, answer: frame.answer };
      });
    } else if (channel === "supervision") {
      turns = await assignmentHistory(pool, db, subject, mark);
      if (summary && mark.through)
        summary = await store(mark.through).open("rolling_summary", summary);
    }
    const bot = await db.bot.findFirstOrThrow({
      where: { id: botId, spaceId, archivedAt: null },
      select: { instructions: true, description: true },
    });
    const model = await deps.resolveModel(scope);
    const selected = resolveRuntimeModel(model).model;
    const window = model.contextWindow ?? selected?.contextWindow;
    if (!window || !Number.isSafeInteger(window) || window <= 0)
      throw Error("模型上下文窗口不可用");
    const { windowUsage, operatorMaxTokens, resolveCompletionMaxTokens } = topicWindow;
    const reserve = resolveCompletionMaxTokens(
      selected?.maxTokens,
      model.maxTokens,
      undefined,
      selected?.reasoning ?? false,
      window,
      selected ? operatorMaxTokens(selected) : undefined,
    );
    const estimate = usage(
      windowUsage(window, reserve, 0).available,
      bot.instructions || bot.description,
      summary && thread ? formatTopicSummary(summary) : summary,
      turns,
      mark.at,
    );
    const status = {
      ...measuredUsage(
        estimate,
        mark.excluded.length || (topic && topic.generation !== "0") ? null : mark.usage,
        model,
      ),
      outputReserve: reserve,
      totalWindow: window,
      compressedSummaryChars: summary.length,
      windowSource: model.contextWindow ? "configuration" : "pi_runtime",
      conversationId: conversation,
      botId,
      channel,
      topicGeneration: topic?.generation,
      compactionGeneration: thread?.historyCompactionGeneration ?? mark.through ?? null,
      compactionSource: summary ? (mark.source ?? "auto") : null,
      topicSources: mark.topicSources ?? {},
      excluded: mark.excluded,
    };
    return { status, thread, mark, turns, summary, store };
  };
  const { status: before, thread, mark, turns, summary, store } = await load();
  if (!compact) return before;
  const earlier = turns.slice(0, -1);
  const through = earlier.at(-1)?.id;
  if (!through)
    return { before, after: before, notice: "至少保留最新一轮，暂无更早的对话可压缩。" };
  const budget = summaryBudget(summary, earlier);
  const unchanged = () => ({
    before,
    after: before,
    notice: "上下文较短或摘要未节省空间，已保留原上下文。",
  });
  if (budget < 12) return unchanged();
  let next = summary;
  let chunk: string[] = [];
  async function flush() {
    next = await infer(
      JSON.stringify({ summary: next, history: chunk }),
      compactInstructions(budget),
    );
    chunk = [];
  }
  for (const t of earlier) {
    const item = JSON.stringify([t.prompt, t.answer]);
    for (let i = 0; i < item.length; i += 16000) {
      chunk.push(item.slice(i, i + 16000));
      if (chunk.join("").length >= 16000) await flush();
    }
  }
  if (chunk.length) await flush();
  next = compactParagraph(next, budget);
  if (!next || !savesHistory(summary, earlier, next)) return unchanged();
  const { mark: fresh, status: now, thread: latestThread, turns: currentTurns } = await load();
  if (
    before.topicGeneration !== now.topicGeneration ||
    before.compactionGeneration !== now.compactionGeneration ||
    fresh.epoch !== mark.epoch ||
    fresh.authEpoch !== mark.authEpoch ||
    fresh.revision !== mark.revision ||
    fresh.through !== mark.through ||
    fresh.at !== mark.at ||
    now.provider !== before.provider ||
    now.model !== before.model ||
    now.threshold !== before.threshold ||
    now.totalWindow !== before.totalWindow ||
    now.outputReserve !== before.outputReserve ||
    now.maxTokens !== before.maxTokens ||
    latestThread?.nextMessageSeq !== thread?.nextMessageSeq ||
    JSON.stringify(currentTurns) !== JSON.stringify(turns) ||
    JSON.stringify(fresh.excluded) !== JSON.stringify(mark.excluded)
  )
    return { conflict: true };
  if (thread) {
    const saved = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM public.threads WHERE id=${conversation} FOR UPDATE`;
      if (
        !usesDefaultTopicBoundary(subject.kind) &&
        (await composerTopic(tx, org, spaceId, userId, conversation)).generation !==
          before.topicGeneration
      )
        return { count: 0 };
      await tx.$queryRaw`SELECT set_config('app.composer_manual',${conversation},true)`;
      return tx.thread.updateMany({
        where: {
          id: conversation,
          spaceId,
          userId,
          botId,
          historyCompactionGeneration: thread.historyCompactionGeneration,
          historyCompactedUpToSeq: thread.historyCompactedUpToSeq,
          nextMessageSeq: thread.nextMessageSeq,
        },
        data: {
          historyCompactedUpToSeq: Number(through),
          historyCompactionSummary: next,
          historyCompactionGeneration: { increment: 1 },
          historyCompactionRetryAfterSeq: null,
        },
      });
    });
    if (!saved.count) return { conflict: true };
  }
  await cmd({
    action: "compact",
    channel,
    conversation,
    through,
    expected: mark.through ?? null,
    epoch: mark.epoch ?? null,
    exclusions: mark.excluded,
    ...(mark.revision !== undefined ? { revision: mark.revision } : {}),
    ...(mark.authEpoch !== undefined ? { authEpoch: mark.authEpoch } : {}),
    summary: channel === "supervision" ? await store(through).seal("rolling_summary", next) : next,
  });
  return { before, after: (await load()).status };
}
