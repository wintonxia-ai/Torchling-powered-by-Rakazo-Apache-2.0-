// @vitest-environment jsdom

import { BOT_COLORS } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { composerDraftKey } from "../../lib/composer/composer-draft";
import { chatAlertRoute } from "../../pages/shell/use-shell-navigation";
import { keepAliveSlotId } from "../KeepAliveHost";
import { workspaceRoute } from "../registry";
import { WorkbenchChatArea } from "./chat-area";
import {
  parseRouteThread,
  topicDraftThreadId,
  workbenchChatPath,
  writableNativeSingleChat,
} from "./multi-thread";
import type { WorkbenchController } from "./use-workbench-controller";

it("maps Home and topic routes onto the workbench KeepAlive slot", () => {
  const params = new URLSearchParams();
  expect(workspaceRoute("/app/bot-1", params)).toBe("workbench");
  expect(workspaceRoute("/app/bot-1/chats/topic-1", params)).toBe("workbench");
  expect(workspaceRoute("/w/workbench/bot-1/chats/topic-1", params)).toBe("workbench");
  expect(keepAliveSlotId("workbench")).toBe("workbench");
  expect(parseRouteThread("/app/bot-1/chats/topic-1")).toEqual({
    botId: "bot-1",
    threadId: "topic-1",
  });
  expect(parseRouteThread("/w/workbench/bot-1/chats/topic-1")).toEqual({
    botId: "bot-1",
    threadId: "topic-1",
  });
  expect(workbenchChatPath("bot-1")).toBe("/app/bot-1");
  expect(workbenchChatPath("bot-1", "topic-1", "home-1")).toBe("/app/bot-1/chats/topic-1");
  expect(workbenchChatPath("bot-1", "home-1", "home-1")).toBe("/app/bot-1");
});

it("isolates Home and topic composer drafts and opens topic alerts on the chats route", () => {
  expect(composerDraftKey({ botId: "bot-1" })).toBe("bot:bot-1");
  expect(composerDraftKey({ botId: "bot-1", threadId: "topic-1" })).toBe(
    "bot:bot-1:thread:topic-1",
  );
  expect(topicDraftThreadId(undefined, "home-1")).toBeUndefined();
  expect(topicDraftThreadId("home-1", "home-1")).toBeUndefined();
  expect(topicDraftThreadId("topic-1", "home-1")).toBe("topic-1");
  expect(chatAlertRoute({ botId: "bot-1", threadId: "topic-1" })).toBe("/app/bot-1/chats/topic-1");
});

it("shows the multi-thread bar only for writable native 1v1 bots", () => {
  expect(writableNativeSingleChat({ embedded: true, inGroup: false, mode: "private" })).toBe(true);
  expect(writableNativeSingleChat({ embedded: true, inGroup: false, mode: "organization" })).toBe(
    true,
  );
  expect(writableNativeSingleChat({ embedded: true, inGroup: false, mode: "project" })).toBe(true);
  expect(writableNativeSingleChat({ embedded: true, inGroup: true, mode: "private" })).toBe(false);
  expect(
    writableNativeSingleChat({
      embedded: true,
      inGroup: false,
      assignmentId: "asg-1",
      mode: "supervision",
    }),
  ).toBe(false);
  expect(
    writableNativeSingleChat({
      embedded: true,
      inGroup: false,
      mode: "public",
      sharedOrPublic: true,
    }),
  ).toBe(false);
});

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  vi.unstubAllGlobals();
});

vi.mock("./use-insight", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./use-insight")>();
  return {
    ...actual,
    useInsight: () => ({
      data: { data: { spaceId: "home", available: true } },
      isError: false,
      isFetching: false,
      revoked: false,
    }),
  };
});
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({ lastMessages: "/w/messages" }),
}));
vi.mock("../../pages/shell/chat/transcript", () => ({
  Transcript: () => <div data-testid="mock-transcript" />,
}));
vi.mock("../../pages/torchling/meetings/MeetingPreFlightCard", () => ({
  ThreadMeetingCard: () => null,
}));
vi.mock("../../pages/torchling/goals/GoalPrompt", () => ({ GoalPrompt: () => null }));

it("keeps an illegal topic thread on the workbench and offers 返回主聊天", async () => {
  const navigate = vi.fn();
  const controller = {
    userId: "u1",
    inGroup: false,
    groupId: undefined,
    spaces: [{ id: "home", kind: "private", personalMainBotId: "main-bot" }],
    active: {
      id: "main-bot",
      spaceId: "home",
      name: "私人主助手",
      threadId: "thread-1",
      color: BOT_COLORS[0],
    },
    activeSnapshot: null,
    activeThreadId: "missing-thread",
    routeThreadId: "missing-thread",
    threadRead: { status: "denied" },
    composerRunning: false,
    composer: {
      transcriptProps: {},
      sendMessage: vi.fn(),
      clearReply: vi.fn(),
      setSendError: vi.fn(),
      discardThreadAttachments: vi.fn(),
      sendError: null,
      displayedRunError: null,
    },
    chatPreferences: {},
    agentSkills: [],
    view: {},
    focusComposer: vi.fn(),
    clearScrollRequest: vi.fn(),
    refreshActiveThread: vi.fn(),
    thread: {
      resetHistory: vi.fn(),
      clearOpenThread: vi.fn(),
      updateSnapshot: vi.fn(),
      messageScroll: { current: null },
    },
    read: {},
    computerControls: {},
    rpc: { threads: { list: vi.fn(async () => ({ items: [] })), create: vi.fn() } },
    navigate,
  } as unknown as WorkbenchController;
  sessionStorage.setItem(
    "torchling:workspace-selection:u1",
    JSON.stringify({
      conversation: { space: "home", bot: "main-bot", threadId: "missing-thread" },
    }),
  );
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/main-bot/chats/missing-thread"]}>
          <WorkbenchChatArea {...controller} embedded />
        </MemoryRouter>
      </QueryClientProvider>,
    );
  });
  expect(host.querySelector('[data-testid="thread-unavailable-card"]')).toBeTruthy();
  const home = host.querySelector<HTMLButtonElement>('[data-testid="thread-unavailable-home"]')!;
  expect(home.textContent).toContain("返回主聊天");
  await act(async () => home.click());
  expect(navigate).toHaveBeenCalledWith("/app/main-bot");
  expect(
    JSON.parse(sessionStorage.getItem("torchling:workspace-selection:u1") ?? "{}").conversation
      .threadId,
  ).toBeUndefined();
});
