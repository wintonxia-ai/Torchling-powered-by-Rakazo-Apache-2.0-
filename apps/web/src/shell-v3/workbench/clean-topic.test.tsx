// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readComposerDraft } from "../../lib/composer/composer-draft";
import { queryClient as appQueryClient } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { WorkbenchChatArea } from "./chat-area";
import {
  applyTopicBoundaryToSnapshot,
  readStoredTopicBoundary,
  writeStoredTopicBoundary,
} from "./clean-topic";
import { PrivateTopics } from "./insight-panels";
import type { WorkbenchController } from "./use-workbench-controller";

const mockContextInsight = vi.hoisted(() => ({
  value: {
    data: { data: { spaceId: "home", available: true } } as Record<string, unknown>,
    isError: false,
    isFetching: false,
    revoked: false,
  },
}));
const mockTranscriptCalls = vi.hoisted(() => ({
  lastProps: null as null | Record<string, unknown>,
}));

vi.mock("./use-insight", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./use-insight")>();
  return {
    ...actual,
    useInsight: () => mockContextInsight.value,
  };
});
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({ lastMessages: "/w/messages" }),
}));
vi.mock("../../pages/shell/chat/transcript", () => ({
  Transcript: (props: Record<string, unknown>) => {
    mockTranscriptCalls.lastProps = props;
    const messages =
      (props.transcript as { messages?: Array<{ id: string; seq?: number }> } | undefined)
        ?.messages ?? [];
    return (
      <div data-testid="mock-transcript">
        消息列表:{messages.map((m) => `${m.id}@${m.seq ?? "?"}`).join(",")}
      </div>
    );
  },
}));
vi.mock("../../pages/shell/chat/CompanyPrivateChat", () => ({ CompanyPrivateChat: () => null }));
vi.mock("../../pages/shell/composer/chat-composer-area", () => ({
  ChatComposerArea: () => <div data-testid="mock-composer" />,
}));
vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));
vi.mock("../../components/call/CallCard", () => ({ CallReturnBar: () => null }));
vi.mock("../../stage-a/runtime/ManagedDesktop", () => ({ ManagedDesktop: () => null }));
vi.mock("../../stage-a/evolution/EvolutionProposalInbox", () => ({
  EvolutionProposalInbox: () => null,
}));
vi.mock("../../pages/torchling/meetings/MeetingPreFlightCard", () => ({
  ThreadMeetingCard: () => null,
}));
vi.mock("../../pages/torchling/goals/GoalPrompt", () => ({ GoalPrompt: () => null }));

describe("private primary Bot clean topic flow", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let client: QueryClient;

  beforeEach(() => {
    mockContextInsight.value = {
      data: { data: { spaceId: "home", available: true } },
      isError: false,
      isFetching: false,
      revoked: false,
    };
    mockTranscriptCalls.lastProps = null;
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
    appQueryClient.clear();
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function makeController(overrides: Partial<WorkbenchController> = {}) {
    const active = {
      id: "main-bot",
      spaceId: "home",
      name: "私人主助手",
      threadId: "thread-1",
      color: BOT_COLORS[0],
    };
    const refreshActiveThread = vi.fn(async () => undefined);
    const clearOpenThread = vi.fn();
    const clearReply = vi.fn();
    const setSendError = vi.fn();
    const stop = vi.fn(async () => ({ ok: true }));
    const controller = {
      userId: "u1",
      inGroup: false,
      groupId: undefined,
      spaces: [{ id: "home", kind: "private", personalMainBotId: "main-bot" }],
      active,
      activeSnapshot: {
        threadId: "thread-1",
        botId: "main-bot",
        messages: [{ id: "m1", threadId: "thread-1", seq: 1, role: "user", blocks: [] }],
        olderCursor: null,
        cursor: 1,
        run: null,
      },
      composerRunning: false,
      composer: {
        transcriptProps: {},
        sendMessage: vi.fn(),
        clearReply,
        setSendError,
        discardThreadAttachments: vi.fn(),
        sendError: null,
        displayedRunError: null,
      },
      chatPreferences: {},
      agentSkills: [],
      view: {},
      focusComposer: vi.fn(),
      clearScrollRequest: vi.fn(),
      refreshActiveThread,
      thread: {
        resetHistory: vi.fn(),
        clearOpenThread,
        updateSnapshot: vi.fn(),
        messageScroll: { current: null },
      },
      read: {},
      computerControls: {},
      rpc: {
        threads: {
          stop,
          list: vi.fn(async () => ({ items: [] })),
          create: vi.fn(async () => ({
            id: "topic-2",
            isHome: false,
            title: null,
            archivedAt: null,
            status: "idle",
            unread: false,
          })),
        },
      },
      navigate: vi.fn(),
      queries: {
        threads: {
          get: {
            queryKey: ({ input }: { input: unknown }) => ["threads", "get", input],
          },
        },
        voice: { status: { key: () => ["voice"] } },
      },
      ...overrides,
    } as unknown as WorkbenchController;
    return { controller, refreshActiveThread, clearOpenThread, clearReply, setSendError, stop };
  }

  it("hides the old clean-topic header button and shows the multi-thread bar for writable 1v1 bots", async () => {
    const { controller } = makeController();
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.querySelector('[data-testid="new-topic-trigger"]')).toBeNull();
    expect(host.textContent).not.toContain("新开干净会话");
    expect(host.querySelector('[data-testid="thread-tab-bar"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="thread-tab-create"]')).toBeTruthy();

    const grouped = makeController({ inGroup: true, groupId: "g1" }).controller;
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...grouped} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.querySelector('[data-testid="thread-tab-bar"]')).toBeNull();
  });

  it("creates a physical topic thread from the tab bar without location.reload", async () => {
    const reloadSpy = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload: reloadSpy });
    const navigate = vi.fn();
    const { controller } = makeController({ navigate });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const btn = host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-create"]')!;
    await act(async () => {
      btn.click();
      await flush();
    });
    expect(controller.rpc.threads.create).toHaveBeenCalledWith({ botId: "main-bot" });
    expect(navigate).toHaveBeenCalledWith("/app/main-bot/chats/topic-2");
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(readComposerDraft("bot:main-bot")).toBe("");
  });

  it("upgrades the error recovery bar to create a physical topic thread", async () => {
    const navigate = vi.fn();
    const { controller } = makeController({
      navigate,
      composer: {
        transcriptProps: {},
        sendMessage: vi.fn(),
        clearReply: vi.fn(),
        setSendError: vi.fn(),
        discardThreadAttachments: vi.fn(),
        sendError: "上下文冲突，发送受阻",
        displayedRunError: null,
      } as unknown as WorkbenchController["composer"],
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    const recoveryBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="error-new-topic-trigger"]',
    )!;
    expect(recoveryBtn).toBeTruthy();
    expect(recoveryBtn.textContent).toBe("新建专题会话");
    await act(async () => {
      recoveryBtn.click();
      await flush();
    });
    expect(controller.rpc.threads.create).toHaveBeenCalledWith({ botId: "main-bot" });
    expect(navigate).toHaveBeenCalledWith("/app/main-bot/chats/topic-2");
  });

  it("keeps stored topic boundaries read-only in PrivateTopics without the old three buttons", async () => {
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <SpaceRpcProvider spaceId="home">
            <PrivateTopics
              focus={{ uid: "u1", bot: "main-bot", thread: "thread-1" }}
              thread="thread-1"
              name="私人主助手"
              space="home"
              boundary={{
                generation: 1,
                startSeq: 1,
                nextMessageSeq: 5,
                previous: [{ id: "old-1", prompt: "旧提问", answer: "旧回复" }],
              }}
            />
          </SpaceRpcProvider>
        </QueryClientProvider>,
      );
    });
    expect(host.textContent).toContain("旧提问");
    expect(host.textContent).not.toContain("开新话题");
    expect(host.textContent).not.toContain("一键清空");
    expect(host.textContent).not.toContain("回看旧话题");
  });

  it("keeps Home topic-boundary history hidden across F5 reload", async () => {
    const oldMessages = [
      { id: "m1", threadId: "thread-1", seq: 1, role: "user", blocks: [] },
      { id: "m2", threadId: "thread-1", seq: 6, role: "bot", blocks: [] },
    ];
    const staleSnapshot = {
      threadId: "thread-1",
      botId: "main-bot",
      messages: oldMessages,
      olderCursor: 1,
      cursor: 6,
      run: { id: "failed-old-run", status: "failed", error: "旧话题失败" },
    } as unknown as WorkbenchController["activeSnapshot"];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/insights/context")) {
          return Response.json({
            uid: "u1",
            botId: "main-bot",
            spaceId: "home",
            data: { boundary: { generation: 2, startSeq: 1, nextMessageSeq: 7 } },
          });
        }
        if (url.includes("/threads/thread-1/new-topic")) {
          return Response.json({ generation: 3, startSeq: 7 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const { controller } = makeController({
      activeSnapshot: staleSnapshot,
      view: {
        transcriptProps: {
          transcript: { messages: oldMessages },
          olderCursor: 1,
        },
      } as unknown as WorkbenchController["view"],
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    writeStoredTopicBoundary("u1", "home", "main-bot", "thread-1", {
      generation: 3,
      startSeq: 7,
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.querySelector('[data-testid="new-topic-trigger"]')).toBeNull();
    expect(readStoredTopicBoundary("u1", "home", "main-bot", "thread-1")).toEqual({
      generation: 3,
      startSeq: 7,
    });
    // Even though threads.get snapshot still contains pre-boundary messages and old failed run,
    // the chat view immediately switches to the blank clean session welcome state.
    expect(host.querySelector('[data-testid="mock-transcript"]')).toBeNull();
    expect(host.textContent).toContain("和私人主助手开始对话");

    // Simulate F5 reload (unmount + fresh mount) where threads.get still returns pre-boundary history.
    await act(async () => root.unmount());
    root = createRoot(host);
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.querySelector('[data-testid="mock-transcript"]')).toBeNull();
    expect(host.textContent).toContain("和私人主助手开始对话");

    // Once new messages arrive in the clean topic (seq >= 7), only the new messages appear and
    // olderCursor <= 7 stays hidden.
    const mixedMessages = [
      ...oldMessages,
      { id: "m7", threadId: "thread-1", seq: 7, role: "user", blocks: [] },
      { id: "m8", threadId: "thread-1", seq: 8, role: "bot", blocks: [] },
    ];
    const afterSend = makeController({
      activeSnapshot: {
        threadId: "thread-1",
        botId: "main-bot",
        messages: mixedMessages,
        olderCursor: 7,
        cursor: 8,
        run: null,
      } as unknown as WorkbenchController["activeSnapshot"],
      view: {
        transcriptProps: {
          transcript: { messages: mixedMessages },
          olderCursor: 7,
        },
      } as unknown as WorkbenchController["view"],
    }).controller;
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...afterSend} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.querySelector('[data-testid="mock-transcript"]')?.textContent).toBe(
      "消息列表:m7@7,m8@8",
    );
    expect(mockTranscriptCalls.lastProps?.olderCursor).toBeNull();
  });

  it("hides pre-boundary history after F5 in a fresh browser using server context boundary", async () => {
    localStorage.clear();
    mockContextInsight.value = {
      data: {
        uid: "u1",
        botId: "main-bot",
        spaceId: "home",
        data: {
          conversationId: "thread-1",
          boundary: { generation: 4, startSeq: 10, nextMessageSeq: 10 },
        },
      },
      isError: false,
      isFetching: false,
      revoked: false,
    };

    const { controller } = makeController({
      activeSnapshot: {
        threadId: "thread-1",
        botId: "main-bot",
        messages: [
          { id: "old-a", threadId: "thread-1", seq: 2, role: "user", blocks: [] },
          { id: "old-b", threadId: "thread-1", seq: 9, role: "bot", blocks: [] },
        ],
        olderCursor: 2,
        cursor: 9,
        run: null,
      } as unknown as WorkbenchController["activeSnapshot"],
    });

    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    expect(host.querySelector('[data-testid="mock-transcript"]')).toBeNull();
    expect(host.textContent).toContain("和私人主助手开始对话");
  });

  it("preserves pending/live rows and active runs while slicing pre-boundary messages", () => {
    const sliced = applyTopicBoundaryToSnapshot(
      {
        threadId: "thread-1",
        botId: "main-bot",
        cursor: 12,
        olderCursor: 11,
        run: { id: "run-live", status: "running" },
        activeRuns: [{ id: "run-live", status: "running" }],
        messages: [
          { id: "m5", threadId: "thread-1", seq: 5, role: "user", blocks: [] },
          { id: "m10", threadId: "thread-1", seq: 10, role: "user", blocks: [] },
          { id: "pending:n1", threadId: "thread-1", seq: 0, role: "user", blocks: [] },
          { id: "progress:run-live", threadId: "thread-1", seq: 0, role: "bot", blocks: [] },
        ],
      } as unknown as NonNullable<WorkbenchController["activeSnapshot"]>,
      10,
    );
    expect(sliced?.messages.map((m) => m.id)).toEqual(["m10", "pending:n1", "progress:run-live"]);
    expect(sliced?.olderCursor).toBe(11);
    expect(sliced?.run?.id).toBe("run-live");
  });

  it("restores the composer immediately after unarchiving the viewed topic", async () => {
    const archived = {
      id: "topic-2",
      isHome: false,
      title: "旧专题",
      archivedAt: "2026-12-01T00:00:00Z",
      status: "idle",
      unread: false,
    };
    const snapshot = {
      threadId: "topic-2",
      botId: "main-bot",
      archivedAt: "2026-12-01T00:00:00Z",
      messages: [{ id: "m1", threadId: "topic-2", seq: 1, role: "user", blocks: [] }],
      olderCursor: null,
      cursor: 1,
      run: null,
    };
    const { controller, refreshActiveThread } = makeController({
      routeThreadId: "topic-2",
      activeThreadId: "topic-2",
      activeSnapshot: snapshot as unknown as WorkbenchController["activeSnapshot"],
      rpc: {
        threads: {
          stop: vi.fn(async () => ({ ok: true })),
          list: vi.fn(async () => ({
            items: [
              {
                id: "thread-1",
                isHome: true,
                title: null,
                archivedAt: null,
                status: "idle",
                unread: false,
              },
              archived,
            ],
          })),
          restore: vi.fn(async () => ({ ...archived, archivedAt: null })),
        },
      } as unknown as WorkbenchController["rpc"],
    });
    refreshActiveThread.mockImplementation(async () => {
      snapshot.archivedAt = null as unknown as string;
      controller.activeSnapshot = {
        ...snapshot,
        archivedAt: null,
      } as unknown as WorkbenchController["activeSnapshot"];
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await flush();
    });
    expect(host.querySelector('[data-testid="thread-archived-banner"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="mock-composer"]')).toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="thread-archived-restore"]')!.click();
      await flush();
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(refreshActiveThread).toHaveBeenCalled();
    expect(host.querySelector('[data-testid="thread-archived-banner"]')).toBeNull();
    expect(host.querySelector('[data-testid="mock-composer"]')).toBeTruthy();
  });
});
