// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { CanvasHandoffBlock } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act, createRef, memo, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@lingui/core/macro", () => ({
  t: (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, ""),
}));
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

import {
  buildScopedWindowIframeUrl,
  CanvasScopedWindowHost,
  consumeScopedWindowExchangeCode,
  isSameOriginAsTorchling,
  parseDualModeSnapshotResponse,
  resetConsumedExchangeCodes,
} from "../../components/doc-host/CanvasScopedWindowHost";
import { CanvasHandoffCard } from "../../components/messages/CanvasHandoffCard";
import { QueryUserProvider } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { Composer } from "../../pages/shell/composer/composer";
import { announce } from "../../stage-a/live/transport";
import { PaneLayout } from "./columns";
import {
  SPLIT_DOC_MIN_WIDTH,
  useWorkbenchDocPane,
  WorkbenchDocPaneProvider,
  WorkbenchRightPaneHost,
} from "./doc-pane-context";

const BINDING_ID = "33333333-3333-4333-8333-333333333333";

function makeHandoff(overrides: Partial<CanvasHandoffBlock> = {}): CanvasHandoffBlock {
  return {
    kind: "canvas_handoff",
    resourceId: "res-canvas-1",
    resourceType: "canvas_document",
    title: "协同编辑画布",
    summary: "点击可在右侧分屏继续编辑",
    rev: 2,
    anchorLabel: "区域 A",
    thumbnailUrl: "https://cdn.example.com/canvas-thumb.png",
    statusBadge: "待确认",
    actionLabel: "打开画布",
    bindingId: BINDING_ID,
    canvasOrigin: "https://canvas.example.com",
    ...overrides,
  };
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
}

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

describe("Workbench Canvas Split Pane & CanvasScopedWindowHost (M3)", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubEnv("VITE_TORCHLING_V3", "1");
    i18n.load("en", {});
    i18n.activate("en");
    localStorage.clear();
    sessionStorage.clear();
    resetConsumedExchangeCodes();
    setViewportWidth(1440);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/api/v1/dual-mode/bindings/${BINDING_ID}/snapshot`)) {
        return Response.json({
          handoff: makeHandoff({
            rev: 3,
            summary: "快照已刷新至版本 3",
            statusBadge: "已同步",
          }),
        });
      }
      return Response.json({ models: [], selected: null });
    });
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    queryClient.clear();
    host.remove();
    document.body.replaceChildren();
    localStorage.clear();
    sessionStorage.clear();
    resetConsumedExchangeCodes();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens CanvasHandoffCard in right split pane at >=1280px with zero composer flicker, supports expand/back/refresh, session switch, and revocation cleanup", async () => {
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

    const exchangeCode = "secret_onetime_exchange_code_abcdef1234";
    let chatRenders = 0;
    const TrackedChat = memo(function TrackedChat() {
      chatRenders += 1;
      return (
        <div data-testid="chat-column">
          <CanvasHandoffCard
            block={makeHandoff()}
            threadId="thread-main"
            canvasUrl={`https://canvas.example.com/editor/res-canvas-1?exchange_code=${exchangeCode}`}
            exchangeCode={exchangeCode}
          />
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
            onSend={async () => true}
            onStop={async () => {}}
            phoneCallsEnabled={false}
            dictationTranscribe={false}
            draftKey="bot:bot-main"
            enterToSend={true}
            mentionTargets={[]}
            agentSkills={[]}
          />
        </div>
      );
    });

    const renderWorkbench = (scopeKey: string) => (
      <I18nProvider i18n={i18n}>
        <MemoryRouter>
          <QueryClientProvider client={queryClient}>
            <QueryUserProvider value="user-1">
              <SpaceRpcProvider spaceId="space-personal">
                <PaneLayout>
                  <WorkbenchDocPaneProvider enabled scopeKey={scopeKey}>
                    <TrackedChat />
                    <WorkbenchRightPaneHost>
                      <aside data-testid="details-placeholder">助手详情视图</aside>
                    </WorkbenchRightPaneHost>
                  </WorkbenchDocPaneProvider>
                </PaneLayout>
              </SpaceRpcProvider>
            </QueryUserProvider>
          </QueryClientProvider>
        </MemoryRouter>
      </I18nProvider>
    );

    await act(async () => {
      root.render(renderWorkbench("space-personal:bot-main"));
    });

    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();
    const rendersBeforeOpen = chatRenders;
    const observersBeforeOpen = resizeObserverConstructs;

    // Click CanvasHandoffCard action button -> opens right split canvas pane
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-handoff-open"]')!.click();
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeTruthy();
      expect(host.querySelector('[data-testid="canvas-scoped-host"]')).toBeTruthy();
    });

    // Verify mode=scoped-window and exchange_code NEVER leaked to URL, iframe src, or storage.
    const iframe = host.querySelector<HTMLIFrameElement>('[data-testid="canvas-scoped-iframe"]');
    expect(iframe).toBeTruthy();
    expect(iframe?.getAttribute("src")).toContain("mode=scoped-window");
    expect(iframe?.getAttribute("src")).not.toContain(exchangeCode);
    expect(window.location.href).not.toContain(exchangeCode);
    expect(JSON.stringify(localStorage)).not.toContain(exchangeCode);
    expect(JSON.stringify(sessionStorage)).not.toContain(exchangeCode);

    // Zero re-renders of chat column when opening canvas pane.
    expect(chatRenders).toBe(rendersBeforeOpen);
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();

    // Type 12+ ASCII chars and Chinese IME composition in left Composer -> zero flicker
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[name="chat-message"]')!;
    let text = "";
    for (const ch of "CanvasChat99") {
      text += ch;
      setTextareaValue(textarea, text);
    }
    act(() => {
      textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    });
    setTextareaValue(textarea, `${text}画布联调`, false);
    act(() => {
      textarea.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "画布联调" }),
      );
    });
    expect(textarea.value).toBe("CanvasChat99画布联调");
    expect(resizeObserverConstructs).toBe(observersBeforeOpen);
    expect(resizeObserverDisconnects).toBe(0);

    // Click "刷新快照" -> advances monotonically from v2 to v3
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-refresh-snapshot"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="canvas-host-rev"]')?.textContent).toBe("v3");
    });

    // Click "展开弹窗" -> transitions to modal and restores details underneath
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-expand-modal"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(
        document.querySelector('[data-testid="canvas-scoped-host"][aria-modal="true"]'),
      ).toBeTruthy();
    });
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();
    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeTruthy();

    // Close modal
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[aria-label="关闭画布"]')!.click();
    });
    expect(document.querySelector('[data-testid="canvas-scoped-host"]')).toBeNull();

    // Re-open (fresh code already consumed, so test without code for pane flow), then click "返回详情"
    resetConsumedExchangeCodes();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-handoff-open"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeTruthy();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-back-details"]')!.click();
    });
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();
    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeTruthy();

    // Re-open, then switch session -> auto-clears split canvas pane
    resetConsumedExchangeCodes();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-handoff-open"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeTruthy();
    });
    await act(async () => {
      root.render(renderWorkbench("space-personal:bot-other"));
    });
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();

    // Re-open, then trigger conversation revocation -> auto-clears split canvas pane
    resetConsumedExchangeCodes();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-handoff-open"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeTruthy();
    });
    await act(async () => {
      announce("revoked", "conversation");
    });
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();
  });

  it("falls back to modal on narrow viewports (<1280px) without squeezing chat", async () => {
    setViewportWidth(390);
    let openResult: boolean | undefined;

    function Probe() {
      const pane = useWorkbenchDocPane();
      useEffect(() => {
        if (pane) {
          openResult = pane.openCanvas(makeHandoff());
        }
      }, [pane]);
      return null;
    }

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <MemoryRouter>
            <QueryClientProvider client={queryClient}>
              <WorkbenchDocPaneProvider enabled scopeKey="space-personal:bot-main">
                <Probe />
                <CanvasHandoffCard block={makeHandoff()} />
                <WorkbenchRightPaneHost>
                  <aside data-testid="details-placeholder">助手详情</aside>
                </WorkbenchRightPaneHost>
              </WorkbenchDocPaneProvider>
            </QueryClientProvider>
          </MemoryRouter>
        </I18nProvider>,
      );
    });

    expect(SPLIT_DOC_MIN_WIDTH).toBe(1280);
    expect(openResult).toBe(false);
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-handoff-open"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(
        document.querySelector('[data-testid="canvas-scoped-host"][aria-modal="true"]'),
      ).toBeTruthy();
    });
    expect(host.querySelector('[data-testid="workbench-split-canvas-pane"]')).toBeNull();
  });

  it("enforces 30s single-use exchange_code anti-replay and readonly_keep_draft degradation on timeout/revocation", async () => {
    const now = Date.UTC(2026, 11, 26, 1, 0, 0);
    const code = "one_time_code_30s_window_0001";
    expect(consumeScopedWindowExchangeCode(code, now, 30, now + 5_000)).toEqual({ ok: true });
    // Replay of the same exchange_code MUST fail.
    expect(consumeScopedWindowExchangeCode(code, now, 30, now + 6_000)).toEqual({
      ok: false,
      reason: "replayed",
    });
    // Expired (>30s) code MUST fail.
    expect(
      consumeScopedWindowExchangeCode("expired_code_31s_window_0002", now, 30, now + 31_000),
    ).toEqual({
      ok: false,
      reason: "expired",
    });

    // URL sanitizer strips exchange_code/code/token/hash and forces mode=scoped-window.
    expect(
      buildScopedWindowIframeUrl(
        "https://canvas.example.com/view/1?exchange_code=secret123&token=t#frag",
      ),
    ).toBe("https://canvas.example.com/view/1?mode=scoped-window");

    // Replayed exchange_code in CanvasScopedWindowHost immediately degrades to readonly_keep_draft.
    await act(async () => {
      root.render(
        <CanvasScopedWindowHost
          key="replay-case"
          handoff={makeHandoff()}
          surface="pane"
          canvasUrl="https://canvas.example.com/view/1"
          exchangeCode={code}
          exchangeCodeIssuedAtMs={now}
          onClose={() => {}}
        />,
      );
    });
    const replayBanner = host.querySelector('[data-testid="canvas-readonly-banner"]');
    expect(replayBanner).toBeTruthy();
    expect(replayBanner?.getAttribute("data-fallback-mode")).toBe("readonly_keep_draft");

    // Session timeout degrades immediately to readonly_keep_draft while retaining snapshot view.
    vi.useFakeTimers();
    await act(async () => {
      root.render(
        <CanvasScopedWindowHost
          key="timeout-case"
          handoff={makeHandoff()}
          surface="pane"
          canvasUrl="https://canvas.example.com/view/1"
          sessionTtlSec={1}
          onClose={() => {}}
        />,
      );
    });
    expect(host.querySelector('[data-testid="canvas-readonly-banner"]')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1100);
    });
    const timeoutBanner = host.querySelector('[data-testid="canvas-readonly-banner"]');
    expect(timeoutBanner).toBeTruthy();
    expect(timeoutBanner?.getAttribute("data-fallback-mode")).toBe("readonly_keep_draft");
    expect(host.querySelector('[data-testid="canvas-snapshot-view"]')).toBeTruthy();
  });

  it("P2-2: maps M2 { ok: true, snapshot: { latestRev, humanPatchSummary, jobStatus, progressPct, terminal } } on refresh click", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(`/api/v1/dual-mode/bindings/${BINDING_ID}/snapshot`)) {
        return Response.json({
          ok: true,
          snapshot: {
            bindingId: BINDING_ID,
            resourceId: "res-canvas-1",
            resourceType: "canvas_document",
            latestRev: 5,
            humanPatchSummary: "人工已完成一次接线校核并保存 v5",
            jobStatus: "succeeded",
            progressPct: 100,
            terminal: true,
          },
        });
      }
      return Response.json({ ok: false }, { status: 404 });
    });

    const parsed = parseDualModeSnapshotResponse({
      ok: true,
      snapshot: {
        bindingId: BINDING_ID,
        latestRev: 7,
        humanPatchSummary: "测试快照映射",
        jobStatus: "running",
        progressPct: 45,
        terminal: false,
      },
    });
    expect(parsed).toMatchObject({
      bindingId: BINDING_ID,
      rev: 7,
      summary: "测试快照映射",
      jobStatus: "running",
      progressPct: 45,
      terminal: false,
    });

    const updates: CanvasHandoffBlock[] = [];
    await act(async () => {
      root.render(
        <CanvasScopedWindowHost
          key="m2-snapshot-case"
          handoff={makeHandoff({ rev: 2, summary: "初始草稿" })}
          surface="pane"
          onHandoffUpdate={(next) => updates.push(next)}
          onClose={() => {}}
        />,
      );
    });
    expect(host.querySelector('[data-testid="canvas-host-rev"]')?.textContent).toBe("v2");
    expect(host.querySelector('[data-testid="canvas-host-terminal"]')).toBeNull();

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="canvas-refresh-snapshot"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="canvas-host-rev"]')?.textContent).toBe("v5");
    });
    expect(host.querySelector('[data-testid="canvas-host-terminal"]')?.textContent).toContain(
      "终态已收口",
    );
    expect(updates[0]).toMatchObject({
      rev: 5,
      summary: "人工已完成一次接线校核并保存 v5",
      jobStatus: "succeeded",
      progressPct: 100,
      terminal: true,
    });
  });

  it("P2-3: strictly blocks canvasUrl sharing Torchling origin from allow-same-origin iframe embedding", async () => {
    const torchlingHost = "https://torchling.example.test";
    expect(isSameOriginAsTorchling(`${torchlingHost}/chat/main`, torchlingHost)).toBe(true);
    expect(isSameOriginAsTorchling("https://canvas.example.com/view/1", torchlingHost)).toBe(false);
    expect(buildScopedWindowIframeUrl(`${torchlingHost}/chat/main`, torchlingHost)).toBeNull();
    expect(buildScopedWindowIframeUrl("https://canvas.example.com/view/1", torchlingHost)).toBe(
      "https://canvas.example.com/view/1?mode=scoped-window",
    );

    // Simulate Torchling running on https://torchling.example.test in jsdom location
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: new URL(`${torchlingHost}/workspace`),
    });
    try {
      await act(async () => {
        root.render(
          <CanvasScopedWindowHost
            key="same-origin-block-case"
            handoff={makeHandoff({ canvasOrigin: torchlingHost })}
            surface="pane"
            canvasUrl={`${torchlingHost}/api/v1/secret-page`}
            onClose={() => {}}
          />,
        );
      });
      expect(host.querySelector('[data-testid="canvas-scoped-iframe"]')).toBeNull();
      expect(host.querySelectorAll('[data-testid="canvas-same-origin-blocked"]')).toHaveLength(1);
      expect(host.querySelector('[data-testid="canvas-snapshot-view"]')).toBeTruthy();
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
