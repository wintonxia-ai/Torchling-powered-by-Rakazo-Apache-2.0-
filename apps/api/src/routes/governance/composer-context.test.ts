import { describe, expect, it } from "vitest";
import {
  activeAfter,
  compactParagraph,
  estimateTokens,
  savesHistory,
  summaryBudget,
  usage,
} from "./composer-context.js";

describe("composer context accounting", () => {
  it("ignores excluded turns and the earlier summarized prefix", () => {
    const rows = ["a", "b", "c", "d"].map((id) => ({ id }));
    const mark = { at: null, summary: "prior", through: "b", excluded: ["a", "c"] };
    expect(activeAfter(rows, mark)).toEqual([{ id: "d" }]);
    expect(activeAfter(rows, { ...mark, through: null })).toEqual([{ id: "b" }, { id: "d" }]);
  });
  it("includes persona, summary, framing and the remaining turns", () => {
    expect(estimateTokens("Test计划🎯")).toBe(4);
    expect(
      usage(100, "规范", "摘要", [{ id: "a", prompt: "abcd", answer: "确认" }], "yesterday"),
    ).toMatchObject({
      usedTokens: 15,
      remainingTokens: 85,
      remainingPercent: 85,
      activeTurnCount: 1,
      compressedSummaryChars: 2,
      lastCompactedAt: "yesterday",
    });
  });
  it("clamps remaining capacity to zero and hides stale compaction dates", () => {
    expect(usage(2, "角色约束", "", [], "yesterday")).toMatchObject({
      remainingTokens: 0,
      remainingPercent: 0,
      lastCompactedAt: null,
    });
  });
});

describe("manual compaction payload", () => {
  const prefix = [
    { id: "1", prompt: "第一轮复核交付计划。".repeat(12), answer: "明天反馈进度。".repeat(16) },
  ];
  it("keeps an unprofitable turn intact including the cost of framing", () => {
    const tiny = [{ id: "0", prompt: "好", answer: "收到" }];
    expect(summaryBudget("", tiny)).toBeLessThan(12);
    expect(savesHistory("", tiny, "好")).toBe(false);
    expect(savesHistory("", prefix, " ")).toBe(false);
    expect(savesHistory("", prefix, "<".repeat(90))).toBe(false);
    expect(savesHistory("", prefix, "明天反馈进度。")).toBe(true);
  });
  it("does not split decimal quantities or emit the repeated heading when the model echoes input", () => {
    const raw = "滚动摘要\n预算为128.9万元。预算为128.9万元。明天复核。";
    expect(compactParagraph(raw, 16)).toBe("预算为128.9万元。明天复核。");
    expect(compactParagraph("预算为128.9万元。", 8)).toBe("");
    expect(compactParagraph("收齐文件。\n下周验收。", 40)).toBe("收齐文件。 下周验收。");
  });
  it("budgets only the summarized prefix and enforces a hard cap", () => {
    expect(summaryBudget("", prefix)).toBeGreaterThan(12);
    expect(summaryBudget("记录".repeat(2000), prefix)).toBe(360);
    expect(compactParagraph("回顾前期的资料搜集进度。".repeat(20), 14)).toBe(
      "回顾前期的资料搜集进度。",
    );
  });
});
