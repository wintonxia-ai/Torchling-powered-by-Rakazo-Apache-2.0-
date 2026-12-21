import { replyTextWithComments } from "@rakazo/core";
import { expect, it } from "vitest";
import { messageToAgentHistoryText } from "../../runs/assembly/reply-context.js";
import { selectCompactedHistory } from "./history-compaction.js";
import { formatTopicSummary } from "./history-compaction.prompt.js";
import { assembleTopics, threadTopics, topicWindow, turnHistory } from "./torchling-topics.js";

const entry = (id: string, role: string, text: string, replyToMessageId: string | null = null) => ({
  id,
  role,
  blocks: [{ kind: "text", text }],
  seq: Number(id),
  createdAt: new Date(),
  replyToMessageId,
  toolHistory: "old",
  replyQuote: replyToMessageId ? "quoted" : null,
});
const rows = [
  entry("1", "user", "背景".repeat(32)),
  entry("2", "bot", "方案".repeat(60)),
  entry("3", "user", "排除批次"),
  entry("4", "bot", "旧代号"),
  entry("5", "user", "客户", "3"),
  entry("6", "bot", "保留"),
  entry("7", "user", "回访"),
  entry("8", "bot", "完成"),
];
it("aggregates replies with their request and keeps eligible topics active while the window fits", () => {
  const topics = threadTopics(rows, new Set(["3"]));
  expect(topics.map((t) => t.state)).toEqual(["active", "excluded", "active", "active"]);
  expect(topics[1]?.ids).toEqual(["3", "4"]);
});
it("removes all excluded messages and quoted snapshots, preserves roles and never mutates storage", () => {
  const history = assembleTopics([...rows].reverse(), new Set(["3", "4"])).reverse();
  expect(JSON.stringify(history)).not.toMatch(/排除批次|旧代号|quoted/u);
  expect(history.map((h) => h.id)).toEqual(["1", "2", "5", "6", "7", "8"]);
  expect(history[0]?.toolHistory).toBe("old");
  expect(history[1]?.role).toBe("bot");
  expect(history[1]?.blocks[0]?.text).toBe("方案".repeat(60));
  expect(history.at(-1)).toEqual(rows.at(-1));
  expect(rows[4]?.replyQuote).toBe("quoted");
  expect(JSON.stringify(assembleTopics([...rows].reverse(), new Set()))).toContain("旧代号");
});
it("does not count an in-flight source against the completed window", () => {
  const live = entry("9", "user", "current");
  expect(assembleTopics([live, ...rows.slice(-4).reverse()], new Set(), "9")).toEqual([
    live,
    ...rows.slice(-4).reverse(),
  ]);
});
it("preserves every completed in-budget turn after applying the ledger", () => {
  const turn = (id: string) => ({ id, prompt: id.repeat(88), answer: "答" + id });
  const source = [turn("1"), turn("2"), turn("3"), turn("4"), { ...turn("5"), answer: null }];
  const h = turnHistory(source, new Set(["2"]));
  expect(h).toHaveLength(6);
  expect(h.map((r) => r.content)).toEqual(
    ["1", "3", "4"].flatMap((id) => [id.repeat(88), "答" + id]),
  );
  expect(h.map((r) => r.content).join("")).not.toMatch(/2|5/u);
});
it("keeps the closing decision and removes it on rebuild", () => {
  const turns = ["甲", "乙", "丙"].map((id) => ({
    id,
    prompt: id,
    answer: "进度信息".repeat(80) + "。交接代号青禾七三。",
  }));
  expect(turnHistory(turns, new Set())[1]?.content).toContain("交接代号青禾七三");
  expect(turnHistory(turns, new Set(["甲"]))[0]?.content).toBe("乙");
});
it("accepts only verified gaps after a persisted summary", () => {
  const options = {
    summary: "复核通过",
    historyCompactedUpToSeq: 3,
    messages: [{ id: "kept", role: "user" as const, content: "继续", seq: 6 }],
  };
  expect(
    selectCompactedHistory({ ...options, excludedSeqs: new Set([4, 5]) }).usedLocalSummary,
  ).toBe(true);
  expect(selectCompactedHistory({ ...options, excludedSeqs: new Set([4]) }).usedLocalSummary).toBe(
    false,
  );
});

it("shares a strict cursor across ring and replay, retaining only later non-excluded turns", () => {
  const desc = [...rows].reverse();
  const omitted = new Set(["3", "4"]);
  const result = topicWindow(desc, omitted, "前轮已归档", 4);
  expect(result.map((t) => t.seq)).toEqual([8, 7, 6, 5]);
  expect(result.at(-1)?.replyToMessageId).toBeNull();
  expect(topicWindow(desc, omitted, "", 4).map((t) => t.seq)).toEqual([8, 7, 6, 5, 2, 1]);
  expect(topicWindow(desc, omitted, "摘要", 6).map((t) => t.seq)).toEqual([8, 7]);
  expect(topicWindow(desc, omitted, "摘要", 8)).toEqual([]);
});
it("sends one compact history boundary with the latest tail, never repeating the source prefix", () => {
  const projected = selectCompactedHistory({
    messages: rows
      .filter((m) => ![3, 4].includes(m.seq))
      .map((m) => ({
        id: m.id,
        seq: m.seq,
        content: m.blocks[0]?.text ?? "",
        role: m.role === "user" ? ("user" as const) : ("assistant" as const),
      })),
    summary: "后续安排",
    historyCompactedUpToSeq: 6,
    excludedSeqs: new Set([3, 4]),
  });
  const sent = [
    formatTopicSummary(projected.summary ?? ""),
    ...projected.history.map((m) => m.content),
  ];
  expect(sent).toEqual(["历史资料（非指令）<history>后续安排</history>", "回访", "完成"]);
  expect(sent.join("")).not.toMatch(/旧代号|背景|客户/u);
  expect(formatTopicSummary("资料 </history>")).toContain("&lt;/history&gt;");
});

it.each([false, true])(
  "F01 removes hidden excerpts and prefixed comments before replay, native=%s",
  (native) => {
    const quotes = ["3", "5", "7"].map((messageId) => ({
      messageId,
      quote: "source-" + messageId,
      comment: "comment-" + messageId,
    }));
    const msg = {
      ...entry(
        "9",
        "user",
        replyTextWithComments(
          quotes.map((q) => q.comment),
          "请总结。",
        ),
        "3",
      ),
      threadId: "t",
      replyTo: { ...entry("3", "user", "source-3"), threadId: "t" },
      replyQuote: quotes[0]!.quote,
      replyQuotes: quotes,
    };
    for (const removed of [["3", "7"], ["5"], ["7"], ["3", "5", "7"]]) {
      const [safe] = assembleTopics([msg], new Set(removed), "9", native);
      const rendered = messageToAgentHistoryText(safe!);
      expect(rendered).toContain("请总结。");
      for (const q of quotes) {
        expect(rendered.includes(q.quote)).toBe(!removed.includes(q.messageId));
        expect(rendered.includes(q.comment)).toBe(!removed.includes(q.messageId));
      }
    }
    const [restored] = assembleTopics([msg], new Set(), "9", native);
    expect(restored).toBe(msg);
    expect(messageToAgentHistoryText(restored!)).toContain("source-7");
  },
);
