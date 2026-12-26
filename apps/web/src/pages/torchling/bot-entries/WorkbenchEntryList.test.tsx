// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConversationEntry } from "./types";
import { WorkbenchEntryList } from "./WorkbenchEntryList";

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
    origin: "workbench",
    ...overrides,
  };
}

const assistant = entry({
  conversationId: "conv-assistant",
  name: "助手甲",
  botScope: "private-assistant",
  preview: "忽略我",
  time: "09:00",
});
const privateBot = entry({
  conversationId: "conv-private",
  name: "Bot甲",
  botScope: "private",
  preview: "忽略我",
  time: null,
});
const intruder = entry({
  conversationId: "conv-intruder",
  name: "Bot乙",
  botScope: "public",
  preview: "忽略我",
  time: "11:00",
});
const sharedId = "conv-shared-1";
const sharedBot = entry({
  conversationId: sharedId,
  name: "Bot丙",
  botScope: "public",
  preview: "忽略我",
  time: "12:00",
  origin: "messages",
});
const freshBot = entry({
  conversationId: "conv-shared-2",
  name: "Bot丁",
  botScope: "public",
  hasHistory: false,
  preview: "忽略我",
  time: null,
  origin: "messages",
});
const projectBot = entry({
  conversationId: "conv-project-1",
  name: "Bot戊",
  botScope: "project",
  hasHistory: true,
  preview: "忽略我",
  time: "09:00",
  origin: "messages",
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
  sessions: readonly ConversationEntry[],
  onOpenConversation: (conversationId: string) => void,
) {
  await act(async () => {
    root.render(<WorkbenchEntryList sessions={sessions} onOpenConversation={onOpenConversation} />);
  });
}

function row(name: string) {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) =>
    item.textContent?.includes(name),
  );
  if (!found) throw new Error(`Missing row ${name}: ${document.body.textContent}`);
  return found;
}

function headings() {
  return Array.from(document.querySelectorAll('[data-slot="section-heading"]')).map(
    (item) => item.textContent,
  );
}

it("lists only private sessions and drops a public bot passed via sessions", async () => {
  await show([assistant, privateBot, intruder], vi.fn());
  expect(container.textContent).toContain("助手甲");
  expect(container.textContent).toContain("Bot甲");
  expect(container.textContent).not.toContain("Bot乙");
});

it("renders the personal group header and its muted description", async () => {
  await show([assistant], vi.fn());
  expect(headings()).toContain("个人会话");
  const description = Array.from(container.querySelectorAll("p")).find(
    (item) => item.textContent === "私人助理与私人 Bot",
  );
  expect(description).not.toBeNull();
});

it("labels private sessions as main Bot or private Bot", async () => {
  await show([assistant, privateBot], vi.fn());
  expect(row("助手甲").textContent).toContain("私人主 Bot");
  expect(row("Bot甲").textContent).toContain("私人 Bot");
});

it("renders the evolution organization as its own group", async () => {
  const member = entry({
    conversationId: "conv-org",
    name: "Bot戊",
    botScope: "private",
    group: "我的进化组织",
    preview: "忽略我",
    time: "08:00",
  });
  await show([assistant, member], vi.fn());
  expect(headings()).toContain("我的进化组织");
  expect(container.textContent).toContain("Bot戊");
});

it("excludes public and project bots regardless of history", async () => {
  await show([sharedBot, freshBot, projectBot], vi.fn());
  expect(container.querySelector("button")).toBeNull();
});
