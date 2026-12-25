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
import { TOPIC_RESET_EVENT } from "./clean-topic";
import { PrivateTopics } from "./insight-panels";
import type { WorkbenchController } from "./use-workbench-controller";

vi.mock("./use-insight", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./use-insight")>();
  return {
    ...actual,
    useInsight: () => ({
      data: { data: { spaceId: "home", available: true } },
      isError: false,
      revoked: false,
    }),
  };
});
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({ lastMessages: "/w/messages" }),
}));
vi.mock("../../pages/shell/chat/transcript", () => ({ Transcript: () => <div>消息列表</div> }));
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
});
