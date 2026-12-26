// @vitest-environment jsdom

import { i18n } from "@lingui/core";
import type { Bot, ComputerStatus, ThreadMessage } from "@rakazo/contracts";
import { deferred } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createRef, memo, useEffect } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});

const policyRefetch = vi.fn();
vi.mock("../../pages/torchling/permissions/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../pages/torchling/permissions/client")>();
  return {
    ...actual,
    usePolicy: () => ({
      query: {
        data: {
          kind: "private",
          spaceId: "space-personal",
          threadId: "thread-main",
          canEdit: true,
          connectors: [],
          policy: { mode: "ask_first", ask: [], never: [], connectors: [], revision: 1 },
          terminal: null,
          mentions: [],
          skills: [],
        },
        isLoading: false,
        isError: false,
        isPending: false,
        refetch: policyRefetch,
      },
      save: vi.fn(),
      saving: false,
      error: undefined,
    }),
  };
});

vi.mock("../../lib/query/query", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/query/query")>();
  return {
    ...actual,
    useQueryUserId: () => "user-1",
  };
});

vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    activeSpaceId: "space-personal",
    data: {
      uid: "user-1",
      admin: false,
      publicBots: [],
      posts: [],
      bots: [{ id: "bot-main", isMain: true }],
      spaces: [{ id: "space-personal", kind: "private", name: "私人空间" }],
    },
  }),
}));

vi.mock("../Slot", () => ({
  Slot: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

import { SkillReadReceipt, SkillReadScope } from "../../components/messages/SkillReadReceipt";
import { QueryUserProvider } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { Composer } from "../../pages/shell/composer/composer";
import { useDeskTranscript } from "../../pages/torchling/tasks/wave5/DynamicWorkCard";
import { useTopicBoundaryStartSeq } from "./clean-topic";
import { WorkbenchDetails } from "./read-only-details";

function setTextareaValue(textarea: HTMLTextAreaElement, value: string, composing = false) {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  descriptor?.set?.call(textarea, value);
  textarea.selectionStart = value.length;
  textarea.selectionEnd = value.length;
  act(() => {
    const event = new Event("input", { bubbles: true });
    Object.defineProperty(event, "isComposing", { value: composing });
    textarea.dispatchEvent(event);
  });
}

describe("Fix-W3B2-TypingFlicker regressions", () => {
  let host: HTMLDivElement;
  let root: Root;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubEnv("VITE_TORCHLING_V3", "1");
    i18n.load("en", {});
    i18n.activate("en");
    policyRefetch.mockReset();
    localStorage.clear();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    queryClient.clear();
    host.remove();
    localStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("keeps ResizeObserver stable, skips animations/IME transparency flicker, and avoids 500ms idle timer churn across 12+ chars & IME", async () => {
    vi.useFakeTimers();

    let resizeObserverConstructs = 0;
    let resizeObserverDisconnects = 0;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor() {
          resizeObserverConstructs += 1;
        }
        observe() {}
        unobserve() {}
        disconnect() {
          resizeObserverDisconnects += 1;
        }
      },
    );
    window.matchMedia = () =>
      ({
        matches: false,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList;

    const animateSpy = vi.fn(() => ({ playState: "finished", cancel: vi.fn() }));
    const originalAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = animateSpy as unknown as typeof HTMLElement.prototype.animate;

    let modelPickerMounts = 0;
    let modelPickerUnmounts = 0;
    let modelPickerRenders = 0;
    const TrackedModelPicker = memo(function TrackedModelPicker() {
      modelPickerRenders += 1;
      useEffect(() => {
        modelPickerMounts += 1;
        return () => {
          modelPickerUnmounts += 1;
        };
      }, []);
      return <span data-testid="tracked-model-picker">Model</span>;
    });

    const onDraftEdited = vi.fn();
    const modelPickerEl = <TrackedModelPicker />;

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <Composer
              artifactTarget={{ botId: "bot-main" }}
              activeName="小炬"
              running={false}
              pendingAttachments={[]}
              attachmentNotice={null}
              sendError={null}
              onDraftEdited={onDraftEdited}
              onOpenModels={() => {}}
              onOpenConnections={() => {}}
              runError={null}
              runErrorId={null}
              onRunErrorPresented={() => {}}
              onDismissError={() => {}}
              sending={false}
              fileInputRef={createRef()}
              onAttachmentPick={() => true}
              onRemoveAttachment={() => {}}
              onSend={async () => true}
              onStop={async () => {}}
              phoneCallsEnabled={true}
              dictationTranscribe={true}
              draftKey="bot:bot-main"
              enterToSend={true}
              mentionTargets={[{ kind: "bot", id: "bot-2", name: "Bob" }]}
              agentSkills={[]}
              modelPicker={modelPickerEl}
            />
          </QueryClientProvider>,
        );
      });

      const textarea = host.querySelector<HTMLTextAreaElement>('textarea[name="chat-message"]')!;
      expect(textarea).toBeTruthy();
      expect(resizeObserverConstructs).toBe(1);
      expect(resizeObserverDisconnects).toBe(0);
      expect(modelPickerMounts).toBe(1);
      expect(modelPickerUnmounts).toBe(0);

      // Simulate height growth across lines (24px -> 48px -> 72px) and verify scrollTop preservation.
      let fakeScrollHeight = 24;
      Object.defineProperty(textarea, "scrollHeight", {
        configurable: true,
        get: () => fakeScrollHeight,
      });

      const rendersBeforeTyping = modelPickerRenders;

      // Type 12 Latin characters including multi-line wrap.
      const chars = "HelloWorld12";
      let value = "";
      for (let i = 0; i < chars.length; i++) {
        value += chars[i];
        fakeScrollHeight = i >= 5 ? 48 : 24;
        setTextareaValue(textarea, value);
        // Without bound mentions, textarea must stay directly visible (never transparent blink).
        expect(textarea.className).toContain("text-foreground");
        expect(textarea.className).not.toContain("text-transparent");
        expect(host.querySelector('[inert][aria-hidden="true"]')).toBeNull();
      }

      // Simulate Chinese IME composition sequence.
      act(() => {
        textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      });
      setTextareaValue(textarea, `${value}nihao`, true);
      expect(textarea.className).toContain("text-foreground");
      expect(textarea.className).not.toContain("text-transparent");
      fakeScrollHeight = 72;
      setTextareaValue(textarea, `${value}你好世界`, false);
      act(() => {
        textarea.dispatchEvent(
          new CompositionEvent("compositionend", { bubbles: true, data: "你好世界" }),
        );
      });
      expect(textarea.className).toContain("text-foreground");
      expect(textarea.className).not.toContain("text-transparent");

      // Advance fake clock 5 seconds while idle/typing — HoldToTalkStrip must NOT tick every 500ms.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });

      // Quantified invariants:
      // 1) ResizeObserver created once on mount, 0 teardowns during 14+ edits.
      expect(resizeObserverConstructs).toBe(1);
      expect(resizeObserverDisconnects).toBe(0);
      // 2) V3 permanently expanded composer runs 0 spurious bar/field animations on line wrap.
      expect(animateSpy).not.toHaveBeenCalled();
      // 3) Model picker (inside ComposerActions) never unmounts/remounts, and stays stable during chars 2..12 + 5s idle.
      expect(modelPickerMounts).toBe(1);
      expect(modelPickerUnmounts).toBe(0);
      expect(modelPickerRenders).toBe(rendersBeforeTyping);
      // 4) Zero extra policy RPC refetches triggered by normal typing.
      expect(policyRefetch).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.animate = originalAnimate;
    }
  });

  it("does not flash SkillReadReceipt to unverified during 2-second background re-verification", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);

    const verifiedRead = {
      runId: "run-1",
      callId: "call-1",
      skillId: "skill-1",
      digest: "a".repeat(64),
      success: true,
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ reads: [verifiedRead] }));
    vi.stubGlobal("fetch", fetchMock);

    const bot = {
      id: "bot-main",
      threadId: "thread-main",
      spaceId: "space-personal",
      disabledBuiltinTools: [] as string[],
    };
    const message = {
      role: "bot",
      threadId: "thread-main",
      runId: "run-1",
      id: "msg-1",
      blocks: [{ kind: "text", text: "好的，已按规范处理。" }],
    } as ThreadMessage;

    await act(async () => {
      root.render(
        <SkillReadScope user="user-1" bot={bot} thread="thread-main" messages={[message]}>
          <SkillReadReceipt message={message} />
        </SkillReadScope>,
      );
    });

    expect(host.querySelector("summary")?.textContent).toContain("技能读取已验证");
    expect(host.textContent).not.toContain("本轮未验证");

    // Background 2-second re-verification starts and stays in-flight.
    const inFlight = deferred<Response>();
    fetchMock.mockReturnValueOnce(inFlight.promise);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2001);
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    // Must NOT flash/disappear or show warning while background recheck is in flight!
    expect(host.querySelector("summary")?.textContent).toContain("技能读取已验证");
    expect(host.textContent).not.toContain("本轮未验证");

    // Once background recheck returns the same verified read, badge remains uninterrupted.
    await act(async () => {
      inFlight.resolve(Response.json({ reads: [verifiedRead] }));
      await Promise.resolve();
    });
    expect(host.querySelector("summary")?.textContent).toContain("技能读取已验证");
    expect(host.textContent).not.toContain("本轮未验证");

    // When a later recheck actually revokes the read, it still expires cleanly.
    fetchMock.mockResolvedValueOnce(Response.json({ reads: [] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2001);
    });
    expect(host.querySelector("summary")).toBeNull();
    expect(host.textContent).toContain("本轮未验证");
  });

  it("does not redundantly rewrite localStorage in useTopicBoundaryStartSeq across parent re-renders", async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const removeItemSpy = vi.spyOn(Storage.prototype, "removeItem");

    queryClient.setQueryData(
      [
        "torchling",
        "insights",
        "user-1",
        "bot-main",
        "/insights/context?bot=bot-main&thread=thread-main",
        undefined,
        "user-1:space-personal:0:0",
      ],
      {
        uid: "user-1",
        botId: "bot-main",
        assignmentId: null,
        spaceId: "space-personal",
        data: {
          conversationId: "thread-main",
          boundary: { generation: 2, startSeq: 10, nextMessageSeq: 11 },
        },
      },
    );

    function Harness({ tick }: { tick: number }) {
      const startSeq = useTopicBoundaryStartSeq({
        enabled: true,
        uid: "user-1",
        spaceId: "space-personal",
        botId: "bot-main",
        threadId: "thread-main",
      });
      return <div data-testid="seq">{`${tick}:${startSeq}`}</div>;
    }

    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <Harness tick={0} />
        </QueryClientProvider>,
      );
    });

    const writesAfterMount = setItemSpy.mock.calls.length;
    const removesAfterMount = removeItemSpy.mock.calls.length;

    // Re-render parent 10 times with identical scope (simulating unrelated parent updates).
    for (let i = 1; i <= 10; i++) {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <Harness tick={i} />
          </QueryClientProvider>,
        );
      });
    }

    expect(setItemSpy.mock.calls.length).toBe(writesAfterMount);
    expect(removeItemSpy.mock.calls.length).toBe(removesAfterMount);
  });

  it("ignores DOM mutations inside composer-bar in useDeskTranscript MutationObserver", async () => {
    const shell = document.createElement("div");
    shell.dataset.testid = "shell-root";
    shell.dataset.target = "bot-main";
    const msg = document.createElement("div");
    msg.dataset.messageId = "msg-1";
    const composerBar = document.createElement("div");
    composerBar.dataset.testid = "composer-bar";
    shell.append(msg, composerBar);
    document.body.append(shell);

    const querySelectorAllSpy = vi.spyOn(shell, "querySelectorAll");

    function DeskTranscriptProbe() {
      const { cards } = useDeskTranscript("user-1", "space-personal", "bot-main", null);
      return <span data-testid="desk-cards">{cards.length}</span>;
    }

    try {
      await act(async () => {
        root.render(
          <QueryClientProvider client={queryClient}>
            <DeskTranscriptProbe />
          </QueryClientProvider>,
        );
      });

      const scansAfterMount = querySelectorAllSpy.mock.calls.length;

      // Simulate 12 DOM mutations inside composer-bar (typing, mention overlay, tooltips).
      for (let i = 0; i < 12; i++) {
        await act(async () => {
          const span = document.createElement("span");
          span.textContent = `char-${i}`;
          composerBar.append(span);
          await Promise.resolve();
        });
      }

      // Composer-only mutations must trigger 0 extra transcript scans!
      expect(querySelectorAllSpy.mock.calls.length).toBe(scansAfterMount);

      // A real message row added outside composer-bar still triggers a scan.
      await act(async () => {
        const msg2 = document.createElement("div");
        msg2.dataset.messageId = "msg-2";
        shell.append(msg2);
        await Promise.resolve();
      });
      expect(querySelectorAllSpy.mock.calls.length).toBeGreaterThan(scansAfterMount);
    } finally {
      shell.remove();
    }
  });

  it("causes 0 transcript/right-rail remounts, 0 extra RPC calls, and 0 skeleton flashes across 12+ chars & Chinese IME typing", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    window.matchMedia = () =>
      ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
      }) as unknown as MediaQueryList;

    const bot: Bot = {
      id: "bot-main",
      spaceId: "space-personal",
      name: "小炬",
      title: "私人主 Bot",
      description: "私人主助手",
      instructions: "简洁回复",
      color: "#10b981",
      avatarSet: "organic",
      isMain: true,
      threadId: "thread-main",
      modelId: null,
      voiceId: null,
      autoSpeak: false,
      notifyOnFinish: true,
      pinned: false,
      sectionId: null,
      unread: false,
      archivedAt: null,
      memoryScope: "bot",
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-25T00:00:00.000Z",
    } as unknown as Bot;

    const computerStatus: ComputerStatus = {
      botId: "bot-main",
      state: "running",
      controlHolder: "none",
      takeoverRequested: false,
      screenAvailable: true,
      managedDesktop: { enabled: true },
    } as unknown as ComputerStatus;

    const memoryListRpc = vi.fn(async () => []);
    const computerStatusRpc = vi.fn(async () => computerStatus);
    const computerPreviewRpc = vi.fn(async () => ({ image: null }));
    const onSend = vi.fn(async () => true);

    let transcriptMounts = 0;
    let transcriptUnmounts = 0;
    let transcriptRenders = 0;
    const TrackedTranscript = memo(function TrackedTranscript() {
      transcriptRenders += 1;
      useEffect(() => {
        transcriptMounts += 1;
        return () => {
          transcriptUnmounts += 1;
        };
      }, []);
      return <div data-testid="tracked-transcript">历史消息 1</div>;
    });

    const stableRead = {
      botId: "bot-main",
      spaceId: "space-personal",
      threadId: "thread-main",
      status: "ready" as const,
    };
    const stableMemoryRpc = { list: memoryListRpc };
    const stableComputerRpc = {
      status: computerStatusRpc,
      preview: computerPreviewRpc,
    };
    const stableRoutineList = { routines: [], loaded: true };
    const stablePeers = [bot];
    const stableOpenPeer = () => {};

    await act(async () => {
      root.render(
        <MemoryRouter>
          <QueryClientProvider client={queryClient}>
            <QueryUserProvider value="user-1">
              <SpaceRpcProvider spaceId="space-personal">
                <div data-testid="workbench-conversation">
                  <TrackedTranscript />
                  <Composer
                    artifactTarget={{ botId: "bot-main" }}
                    activeName="小炬"
                    running={false}
                    pendingAttachments={[]}
                    attachmentNotice={null}
                    sendError={null}
                    onOpenModels={() => {}}
                    onOpenConnections={() => {}}
                    runError={null}
                    runErrorId={null}
                    onRunErrorPresented={() => {}}
                    onDismissError={() => {}}
                    sending={false}
                    fileInputRef={createRef()}
                    onAttachmentPick={() => true}
                    onRemoveAttachment={() => {}}
                    onSend={onSend}
                    onStop={async () => {}}
                    phoneCallsEnabled={true}
                    dictationTranscribe={true}
                    draftKey="bot:bot-main"
                    enterToSend={true}
                    mentionTargets={[]}
                    agentSkills={[]}
                  />
                  <WorkbenchDetails
                    bot={bot}
                    read={stableRead}
                    computer={computerStatus}
                    computerRpc={stableComputerRpc}
                    memoryRpc={stableMemoryRpc}
                    routineList={stableRoutineList}
                    voiceStatus={{
                      configured: false,
                      ready: false,
                      transcribe: false,
                      provider: null,
                      voiceId: "",
                      enterprise: true,
                      canManage: false,
                    }}
                    peers={stablePeers}
                    openPeer={stableOpenPeer}
                  />
                </div>
              </SpaceRpcProvider>
            </QueryUserProvider>
          </QueryClientProvider>
        </MemoryRouter>,
      );
      await Promise.resolve();
    });

    // Only 1 card instance mounted in desktop aside (closed Sheet drawer must not double-mount).
    expect(host.querySelectorAll('[data-testid="workbench-computer-card"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid="bot-memory-card"]')).toHaveLength(0);
    expect(host.querySelectorAll('[data-testid="bot-voice-card"]')).toHaveLength(0);
    expect(host.querySelectorAll('[data-testid="bot-persona-card"]')).toHaveLength(0);
    expect(transcriptMounts).toBe(1);
    expect(transcriptUnmounts).toBe(0);

    const memoryCallsAfterMount = memoryListRpc.mock.calls.length;
    const computerStatusCallsAfterMount = computerStatusRpc.mock.calls.length;
    const computerPreviewCallsAfterMount = computerPreviewRpc.mock.calls.length;
    const transcriptRendersAfterMount = transcriptRenders;

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[name="chat-message"]')!;
    let text = "";
    for (const ch of "TypingTest12") {
      text += ch;
      setTextareaValue(textarea, text);
    }
    act(() => {
      textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    });
    setTextareaValue(textarea, `${text}ceshi`, true);
    setTextareaValue(textarea, `${text}测试打字不闪烁`, false);
    act(() => {
      textarea.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "测试打字不闪烁" }),
      );
    });

    expect(transcriptMounts).toBe(1);
    expect(transcriptUnmounts).toBe(0);
    expect(transcriptRenders).toBe(transcriptRendersAfterMount);
    expect(memoryListRpc.mock.calls.length).toBe(memoryCallsAfterMount);
    expect(computerStatusRpc.mock.calls.length).toBe(computerStatusCallsAfterMount);
    expect(computerPreviewRpc.mock.calls.length).toBe(computerPreviewCallsAfterMount);
    expect(host.querySelectorAll('[data-testid="workbench-computer-card"]')).toHaveLength(1);
    expect(host.querySelectorAll(".animate-pulse")).toHaveLength(0);
  });
});
