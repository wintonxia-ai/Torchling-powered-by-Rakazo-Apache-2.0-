import { expect, it, vi } from "vitest";
import { atPressure, persistThreadPressure, rollingPrefix } from "./thread-pressure.js";

vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/db")>()),
  companyWorkspaceOrg: () => "org",
}));
const model = {
  id: "deepseek-chat",
  provider: "openai-compatible",
  contextWindow: 21024,
  maxTokens: 1024,
} as Parameters<typeof atPressure>[0];
const usage = {
  provider: model.provider,
  model: model.id,
  inputTokens: 14000,
  totalTokens: 14080,
  cacheReadTokens: null,
  cacheWriteTokens: null,
};
it("uses the effective window after reserving output, including the exact threshold", () => {
  expect(atPressure(model, { ...usage, inputTokens: 13999 })).toBe(false);
  expect(atPressure(model, usage)).toBe(true);
  expect(
    atPressure(model, { ...usage, inputTokens: 13000, cacheReadTokens: 960, cacheWriteTokens: 40 }),
  ).toBe(true);
});
it("rejects missing, incompatible and inconsistent provider samples", () => {
  expect(atPressure(model, null)).toBe(false);
  expect(atPressure(model, { ...usage, model: "other" })).toBe(false);
  expect(atPressure(model, { ...usage, provider: "other" })).toBe(false);
  expect(atPressure(model, { ...usage, totalTokens: 100 })).toBe(false);
});

const frame = (id: string) => ({
  id,
  at: new Date(),
  ids: [id, id + "-answer"],
  state: "active",
  prompt: "清单逐份复核。".repeat(250),
  answer: "请保留编号" + id,
  summary: "",
});
const turns = [frame("A"), frame("B")];
it("rolls forward the old summary exactly once, retaining the newest turn", () => {
  const prefix = rollingPrefix(turns, "原有结论", "B");
  expect(prefix?.through).toBe("A-answer");
  expect(prefix?.text.match(/原有结论/g)).toHaveLength(1);
  expect(prefix?.text).toContain("编号A");
  expect(prefix?.text).not.toContain("编号B");
});
it("skips stale, excluded, unfinished or unprofitable prefixes", () => {
  expect(rollingPrefix(turns, null, "A")).toBeUndefined();
  expect(rollingPrefix([frame("B")], null, "B")).toBeUndefined();
  for (const patch of [{ state: "excluded" }, { answer: "" }, { prompt: "短句" }]) {
    expect(rollingPrefix([{ ...frame("A"), ...patch }, frame("B")], null, "B")).toBeUndefined();
  }
});
it("revalidates the tenant, initiating run and exact generation before resolving a model", async () => {
  const actor = { spaceId: "space", userId: "owner" };
  const findFirst = vi.fn(async () => null);
  const run = vi.fn(async () => ({ botId: "bot", sourceMessageId: "source" }));
  const db = { thread: { findFirst }, run: { findFirst: run } } as unknown as Parameters<
    typeof persistThreadPressure
  >[0];
  const resolve = vi.fn(async () => model);
  await persistThreadPressure(db, actor, "thread", { runId: "turn", generation: 8 }, resolve);
  expect(run).toHaveBeenCalledWith({
    where: { ...actor, id: "turn", threadId: "thread", status: "completed", trigger: "user" },
  });
  expect(findFirst).toHaveBeenCalledWith({
    where: {
      ...actor,
      id: "thread",
      botId: "bot",
      groupId: null,
      externalConversationId: null,
      helperBotId: null,
      historyCompactionGeneration: 8,
    },
  });
  expect(resolve).not.toHaveBeenCalled();
});
