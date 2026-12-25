// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readComposerDraft,
  readComposerRetryNonce,
  writeComposerDraft,
  writeComposerRetryNonce,
} from "../../lib/composer/composer-draft";
import { queryClient as appQueryClient } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { WorkbenchChatArea } from "./chat-area";
import {
  applyTopicBoundaryToSnapshot,
  readStoredTopicBoundary,
  TOPIC_RESET_EVENT,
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
vi.mock("../../pages/shell/composer/chat-composer-area", () => ({ ChatComposerArea: () => null }));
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
      rpc: { threads: { stop } },
      ...overrides,
    } as unknown as WorkbenchController;
    return { controller, refreshActiveThread, clearOpenThread, clearReply, setSendError, stop };
  }

  it("shows 新开干净会话 button only for the private primary Bot and hides it for non-primary Bots", async () => {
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
    expect(host.querySelector('[data-testid="new-topic-trigger"]')).toBeTruthy();

    // Non-primary private Bot (personalMainBotId !== active.id) MUST hide the button.
    const secondary = makeController({
      active: {
        id: "helper-bot",
        spaceId: "home",
        name: "辅助助手",
        threadId: "thread-2",
        color: BOT_COLORS[1],
      } as WorkbenchController["active"],
      activeSnapshot: {
        threadId: "thread-2",
        botId: "helper-bot",
        messages: [],
        olderCursor: null,
        cursor: 0,
        run: null,
      } as WorkbenchController["activeSnapshot"],
    }).controller;
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...secondary} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.querySelector('[data-testid="new-topic-trigger"]')).toBeNull();
  });

  it("stops an active run before calling new-topic and smoothly refreshes without location.reload", async () => {
    const calls: string[] = [];
    const reloadSpy = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload: reloadSpy });

    writeComposerDraft("bot:main-bot", "未发送草稿");
    writeComposerRetryNonce("bot:main-bot", "nonce-1");

    const { controller, refreshActiveThread, clearOpenThread, clearReply, setSendError, stop } =
      makeController({
        composerRunning: true,
        activeSnapshot: {
          threadId: "thread-1",
          botId: "main-bot",
          messages: [{ id: "m1", threadId: "thread-1", seq: 1, role: "user", blocks: [] }],
          olderCursor: null,
          cursor: 1,
          run: { id: "run-1", status: "running" },
        } as unknown as WorkbenchController["activeSnapshot"],
      });
    stop.mockImplementation(async () => {
      calls.push("stop");
      return { ok: true };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/insights/context")) {
          calls.push("boundary");
          return Response.json({
            uid: "u1",
            botId: "main-bot",
            spaceId: "home",
            data: { boundary: { generation: 2, startSeq: 1, nextMessageSeq: 7 } },
          });
        }
        if (url.includes("/threads/thread-1/new-topic")) {
          calls.push("new-topic");
          return Response.json({ generation: 3, startSeq: 7 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    const invalidateSpy = vi.spyOn(appQueryClient, "invalidateQueries");

    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    const btn = host.querySelector<HTMLButtonElement>('[data-testid="new-topic-trigger"]')!;
    await act(async () => {
      btn.click();
      btn.click(); // double-click must be ignored by idempotency lock
      await flush();
    });

    expect(calls).toEqual(["stop", "boundary", "new-topic"]);
    expect(stop).toHaveBeenCalledExactlyOnceWith({ botId: "main-bot" });
    expect(reloadSpy).not.toHaveBeenCalled();
    expect(readComposerDraft("bot:main-bot")).toBe("");
    expect(readComposerRetryNonce("bot:main-bot")).toBeNull();
    expect(clearReply).toHaveBeenCalled();
    expect(setSendError).toHaveBeenCalledWith(null);
    expect(clearOpenThread).toHaveBeenCalled();
    expect(refreshActiveThread).toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["torchling", "insights", "u1", "main-bot"],
    });
  });

  it("rescues a 409 response by stopping the run, reloading boundary, and retrying new-topic once", async () => {
    const calls: string[] = [];
    let boundaryReads = 0;
    let topicPosts = 0;

    const { controller, refreshActiveThread, stop } = makeController({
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
    stop.mockImplementation(async () => {
      calls.push("stop");
      return { ok: true };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/insights/context")) {
          boundaryReads += 1;
          calls.push(`boundary:${boundaryReads}`);
          return Response.json({
            uid: "u1",
            botId: "main-bot",
            spaceId: "home",
            data: {
              boundary:
                boundaryReads === 1
                  ? { generation: 1, startSeq: 0, nextMessageSeq: 4 }
                  : { generation: 1, startSeq: 0, nextMessageSeq: 5 },
            },
          });
        }
        if (url.includes("/threads/thread-1/new-topic")) {
          topicPosts += 1;
          calls.push(`new-topic:${topicPosts}`);
          if (topicPosts === 1) return Response.json({ error: "busy" }, { status: 409 });
          return Response.json({ generation: 2, startSeq: 5 });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }),
    );

    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <WorkbenchChatArea {...controller} embedded />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });

    // Error recovery bar also surfaces a one-click clean-topic trigger.
    const recoveryBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="error-new-topic-trigger"]',
    )!;
    expect(recoveryBtn).toBeTruthy();

    await act(async () => {
      recoveryBtn.click();
      await flush();
    });

    expect(calls).toEqual(["boundary:1", "new-topic:1", "stop", "boundary:2", "new-topic:2"]);
    expect(refreshActiveThread).toHaveBeenCalled();
  });

  it("smoothly switches topic in PrivateTopics without location.reload while preserving 回看旧话题", async () => {
    const reloadSpy = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload: reloadSpy });

    const resetEvents: CustomEvent[] = [];
    const listener = (e: Event) => resetEvents.push(e as CustomEvent);
    window.addEventListener(TOPIC_RESET_EVENT, listener);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/threads/thread-1/new-topic")) {
          return Response.json({ generation: 2, startSeq: 5 });
        }
        return Response.json({ ok: true });
      }),
    );

    try {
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

      // Preserves 回看旧话题 entry.
      expect(host.textContent).toContain("回看旧话题");

      const openBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => b.textContent === "开新话题",
      )!;
      await act(async () => openBtn.click());

      const confirmBtn = [
        ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
      ].find((b) => b.textContent === "开新话题")!;
      await act(async () => {
        confirmBtn.click();
        await flush();
      });

      expect(reloadSpy).not.toHaveBeenCalled();
      expect(resetEvents).toHaveLength(1);
      expect(resetEvents[0]?.detail).toMatchObject({
        uid: "u1",
        spaceId: "home",
        botId: "main-bot",
        threadId: "thread-1",
      });
    } finally {
      window.removeEventListener(TOPIC_RESET_EVENT, listener);
    }
  });

  it("clears old thread history immediately on 新开干净会话 and stays clean across F5 reload", async () => {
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

    const { controller, refreshActiveThread } = makeController({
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

    // Before clicking, old messages are rendered in the transcript.
    expect(host.querySelector('[data-testid="mock-transcript"]')?.textContent).toContain(
      "m1@1,m2@6",
    );

    const btn = host.querySelector<HTMLButtonElement>('[data-testid="new-topic-trigger"]')!;
    await act(async () => {
      btn.click();
      await flush();
    });

    expect(refreshActiveThread).toHaveBeenCalled();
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
});
