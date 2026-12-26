// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MessageEntryList } from "./MessageEntryList";
import type { ConversationEntry } from "./types";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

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

const human = entry({
  conversationId: "conv-human",
  name: "成员甲",
  audience: "human",
  pinned: true,
  preview: "下午的评审改到三点",
  time: "10:30",
});
const group = entry({
  conversationId: "conv-group",
  name: "群组甲",
  audience: "group",
  preview: "成员乙：材料已上传",
  time: "昨天",
});
const publicBot = entry({
  conversationId: "conv-public",
  name: "Bot甲",
  botScope: "public",
  preview: "设备清单已整理",
});
const noHistoryBot = entry({
  conversationId: "conv-empty",
  name: "Bot乙",
  botScope: "project",
  hasHistory: false,
  preview: "忽略我",
  time: null,
});
const privateBot = entry({
  conversationId: "conv-private",
  name: "助手甲",
  botScope: "private",
  preview: "私人内容",
  time: "09:00",
  origin: "workbench",
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function show(
  entries: readonly ConversationEntry[],
  onOpenConversation: (conversationId: string) => void,
) {
  await act(async () => {
    root.render(<MessageEntryList entries={entries} onOpenConversation={onOpenConversation} />);
  });
}

function button(name: string) {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
    (item) => item.textContent === name,
  );
  if (!found) throw new Error(`Missing ${name}: ${document.body.textContent}`);
  return found;
}

function row(name: string) {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) =>
    item.textContent?.includes(name),
  );
  if (!found) throw new Error(`Missing row ${name}: ${document.body.textContent}`);
  return found;
}

it("renders the verbatim chip, no-history preview and pin title", async () => {
  await show([human, noHistoryBot], vi.fn());
  expect(button("公共/项目 Bot").textContent).toBe("公共/项目 Bot");
  expect(container.textContent).toContain("尚无历史，可直接打开");
  expect(container.querySelector('[title="已置顶"]')).not.toBeNull();
});

it("opens a no-history row and fires onOpenConversation", async () => {
  const onOpenConversation = vi.fn();
  await show([noHistoryBot], onOpenConversation);
  const target = row("Bot乙");
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
  expect(onOpenConversation).toHaveBeenCalledWith("conv-empty");
});

it("shows only human rows when the human filter is chosen", async () => {
  await show([human, group, publicBot], vi.fn());
  await act(async () => button("同事").click());
  expect(container.textContent).toContain("成员甲");
  expect(container.textContent).not.toContain("群组甲");
  expect(container.textContent).not.toContain("Bot甲");
});

it("does not render a private bot passed in entries", async () => {
  await show([publicBot, privateBot], vi.fn());
  expect(container.textContent).toContain("Bot甲");
  expect(container.querySelector("header button")).toBeNull();
  expect(container.textContent).not.toContain("助手甲");
});

it("renders the empty state when there are no entries", async () => {
  await show([], vi.fn());
  expect(container.textContent).toContain("暂无会话");
});

it("renders a bot avatar and keeps the full name on the title attribute", async () => {
  await show(
    [
      entry({
        conversationId: "conv-avatar",
        name: "行政物业与园区综合服务专员",
        botScope: "public",
        botId: "bot-public",
        color: "violet",
        avatarSet: "organic",
      }),
    ],
    vi.fn(),
  );
  expect(container.querySelector("[data-bot-avatar]")).not.toBeNull();
  expect(
    container.querySelector(".torchling-avatar, .rakazo-organic-avatar, .rakazo-mascot-avatar"),
  ).not.toBeNull();
  expect(container.querySelector('[title="行政物业与园区综合服务专员"]')?.textContent).toBe(
    "行政物业与园区综合服务专员",
  );
});
