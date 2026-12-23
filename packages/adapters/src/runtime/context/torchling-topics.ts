import { blocksWithoutQuoteComments } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { companyWorkspaceOrg, storedMessageBlocks, storedReplyQuotes } from "@rakazo/db";
import { windowUsage, withWindowPolicy } from "../../stage-a/intent/window.js";
import { operatorMaxTokens, resolveCompletionMaxTokens } from "../pi/pi-runtime-limits.js";

type Entry = { id: string; role: string; blocks: unknown; createdAt: Date; seq: number };
type Frame = { id: string; at: Date; prompt: string; answer: string; ids: string[] };
export function brief(text: string, limit = 84) {
  const clean = text.trim().replace(/\s+/gu, " ");
  return clean.length > limit ? clean.slice(0, limit - 1) + "…" : clean;
}
// Extract statements rather than taking a prefix. Keep the closing decision
// and numeric/key facts even when the introduction is very long.
function extract(value: string) {
  const clean = value.trim().replace(/\s+/gu, " ");
  if (clean.length <= 96) return clean;
  const parts = [...new Set(clean.split(/(?<=[；。！？!?])/u).filter(Boolean))];
  const facts = parts
    .slice(1, -1)
    .filter((p) => /\d|代号|交接|截止|结论|决定/u.test(p))
    .join("");
  return [brief(parts[0] ?? "", 44), facts && brief(facts, 60), clean.slice(-48)]
    .filter(Boolean)
    .join(" ");
}
export function rollingText(prompt: string, answer: string) {
  return [extract(prompt), extract(answer)].filter(Boolean).join(" → ");
}
export function topicCards(turns: Frame[], denied: Set<string>) {
  return turns.map((t) => ({
    ...t,
    summary: rollingText(t.prompt, t.answer),
    state: denied.has(t.id) ? "excluded" : "active",
  }));
}
export function threadTopics(ordered: Entry[], denied: Set<string>) {
  const frames: Frame[] = [];
  for (const row of ordered) {
    const blocks = storedMessageBlocks(row);
    const text = blocks
      .flatMap((b) =>
        b.kind === "text" || b.kind === "bot_message_received" || b.kind === "bot_message_sent"
          ? [b.text]
          : [],
      )
      .join("\n");
    const previous = frames.at(-1);
    if (
      !previous ||
      (row.role === "user" && !blocks.some((b) => b.kind === "bot_message_received"))
    ) {
      frames.push({
        id: row.id,
        at: row.createdAt,
        prompt: text || "附件与工作记录",
        answer: "",
        ids: [row.id],
      });
    } else {
      previous.ids.push(row.id);
      if (text) previous.answer += (previous.answer ? "\n" : "") + text;
    }
  }
  return topicCards(frames, denied);
}
export function turnHistory<T extends { id: string; prompt: string; answer: string | null }>(
  rows: T[],
  excluded: Set<string>,
) {
  const visible = rows.filter((t) => t.answer && !excluded.has(t.id));
  return visible.flatMap((t) => [
    { role: "user" as const, content: t.prompt },
    { role: "assistant" as const, content: t.answer ?? "" },
  ]);
}
export async function omittedMessages(
  db: PrismaClient,
  threadId: string,
  userId: string,
  botId: string,
) {
  const org = companyWorkspaceOrg();
  if (!org) return new Set<string>();
  const rows = await db.$queryRaw<
    { id: string }[]
  >`SELECT unnest(entries) AS id FROM torchling_governance.own_workbench_exclusions
 WHERE org=${org} AND uid=${userId} AND bot=${botId} AND channel='thread' AND conversation=${threadId} AND excluded
 UNION ALL SELECT m.id FROM torchling_governance.thread_boundary(${org},current_setting('app.space_id',true),${userId},${threadId},${botId}) d
 JOIN public.messages m ON m."threadId"=${threadId} AND m.seq<d.start_seq`;
  return new Set(rows.map((r) => r.id));
}
/** Project the same descending rows for the ring, the summarizer and isolated Pi replay. */
function projectTopicWindow<
  T extends Entry & { replyToMessageId: string | null; toolHistory: string | null },
>(
  rows: T[],
  denied: Set<string>,
  summary: string | null | undefined,
  through: number | null | undefined,
) {
  const covered = summary?.trim() && through != null ? through : null;
  return assembleTopics(
    covered == null ? rows : rows.filter((m) => m.seq > covered),
    denied,
    undefined,
    covered != null,
  );
}

export function assembleTopics<
  T extends Entry & { replyToMessageId: string | null; toolHistory: string | null },
>(recent: T[], excluded: Set<string>, _source?: string | null, _native = false) {
  const safe = recent
    .filter((t) => !excluded.has(t.id))
    .map((t) => {
      if (!excluded.size) return t;
      const quotes = storedReplyQuotes(t);
      const kept = quotes.filter((q) => !excluded.has(q.messageId));
      const dropFirst =
        (t.replyToMessageId && excluded.has(t.replyToMessageId)) ||
        (quotes.length && quotes[0] !== kept[0]);
      if (!dropFirst && kept.length === quotes.length) return t;
      // Comments also prefix the stored text. Strip that copy before changing
      // the quote list. replyContext will attach only the retained comments.
      return {
        ...t,
        blocks: blocksWithoutQuoteComments(storedMessageBlocks(t), quotes),
        ...(dropFirst ? { replyTo: null, replyToMessageId: null, replyQuote: null } : {}),
        replyQuotes: kept.length ? kept : null,
      };
    });
  // Defer compression until the selected model, tools and attachments are known.
  return safe;
}

import { estimateTokens } from "../../stage-a/intent/window.js";
export const topicWindow = Object.assign(projectTopicWindow, {
  estimateTokens,
  windowUsage,
  withWindowPolicy,
  operatorMaxTokens,
  resolveCompletionMaxTokens,
});
