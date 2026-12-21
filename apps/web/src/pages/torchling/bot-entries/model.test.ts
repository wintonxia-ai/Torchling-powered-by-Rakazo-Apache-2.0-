import { expect, it } from "vitest";
import { entryPreview, filterBy, messageEntries, timeLabel, workbenchSessions } from "./model";
import type { ConversationEntry } from "./types";

function entry(overrides: Partial<ConversationEntry>): ConversationEntry {
  return {
    conversationId: "conv-1",
    name: "Bot甲",
    audience: "bot",
    hasHistory: true,
    pinned: false,
    preview: "收到，正在处理",
    time: "10:00",
    origin: "messages",
    ...overrides,
  };
}

const ids = (entries: ConversationEntry[]) => entries.map((item) => item.conversationId);

it("excludes private and private-assistant bots from messageEntries", () => {
  const human = entry({ conversationId: "conv-human", name: "成员甲", audience: "human" });
  const group = entry({ conversationId: "conv-group", name: "群组甲", audience: "group" });
  const publicBot = entry({ conversationId: "conv-public", name: "Bot甲", botScope: "public" });
  const projectBot = entry({ conversationId: "conv-project", name: "Bot乙", botScope: "project" });
  const privateBot = entry({
    conversationId: "conv-private",
    name: "助手甲",
    botScope: "private",
    origin: "workbench",
  });
  const assistant = entry({
    conversationId: "conv-assistant",
    name: "助手乙",
    botScope: "private-assistant",
    origin: "workbench",
  });
  expect(ids(messageEntries([human, group, publicBot, projectBot, privateBot, assistant]))).toEqual(
    ["conv-human", "conv-group", "conv-public", "conv-project"],
  );
});

it("returns only private kinds and no public bots from workbenchSessions", () => {
  const publicBot = entry({ conversationId: "conv-public", name: "Bot甲", botScope: "public" });
  const privateBot = entry({
    conversationId: "conv-private",
    name: "助手甲",
    botScope: "private",
    origin: "workbench",
  });
  const assistant = entry({
    conversationId: "conv-assistant",
    name: "助手乙",
    botScope: "private-assistant",
    origin: "workbench",
  });
  expect(ids(workbenchSessions([publicBot, privateBot, assistant]))).toEqual([
    "conv-private",
    "conv-assistant",
  ]);
});

it("narrows entries by audience in filterBy", () => {
  const human = entry({ conversationId: "conv-human", name: "成员甲", audience: "human" });
  const group = entry({ conversationId: "conv-group", name: "群组甲", audience: "group" });
  const bot = entry({ conversationId: "conv-bot", name: "Bot甲", botScope: "public" });
  const entries = [human, group, bot];
  expect(ids(filterBy("all", entries))).toEqual(["conv-human", "conv-group", "conv-bot"]);
  expect(ids(filterBy("human", entries))).toEqual(["conv-human"]);
  expect(ids(filterBy("group", entries))).toEqual(["conv-group"]);
  expect(ids(filterBy("bot", entries))).toEqual(["conv-bot"]);
});

it("returns the no-history label from entryPreview", () => {
  expect(entryPreview(entry({ hasHistory: false, preview: "忽略我" }))).toBe(
    "尚无历史，可直接打开",
  );
});

it("returns the entry preview from entryPreview when there is history", () => {
  expect(entryPreview(entry({ hasHistory: true, preview: "下午三点评审" }))).toBe("下午三点评审");
});

it("returns an em dash from timeLabel when time is missing", () => {
  expect(timeLabel(null)).toBe("—");
  expect(timeLabel("")).toBe("—");
});

it("returns the given time from timeLabel when present", () => {
  expect(timeLabel("10:00")).toBe("10:00");
});

it("never presents people or groups carrying stray Bot scopes on the workbench", () => {
  const rows = [
    entry({ audience: "human", botScope: "public" }),
    entry({ audience: "group", botScope: "private-assistant" }),
  ];
  expect(workbenchSessions(rows)).toEqual([]);
});
