// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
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
vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {} }));
vi.mock("../../lib/pages/artifact-open", () => ({
  fetchArtifactBytes: vi.fn(async () => new Uint8Array()),
  downloadArtifact: vi.fn(async () => {}),
  downloadArtifactUrl: vi.fn(),
}));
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
        refetch: vi.fn(),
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

import { ArtifactFileCard } from "../../components/messages/ArtifactFileCard";
import { FileCard } from "../../components/rich-preview/RichFilePreviewModal";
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
import { WorkbenchDetails } from "./read-only-details";

const prefix = "/api/v1/torchling/doc-stream/doc-wb/";
function makeDocTicket(fileName = "计划.md") {
  return {
    docId: "doc-wb",
    ticketId: `t-${Math.random().toString(36).slice(2, 8)}`,
    revisionId: "rev1",
    revisionNo: 1,
    etag: "etag-1",
    fileName,
    ext: "md",
    detectedMime: "text/markdown",
    sizeBytes: 32,
    namespace: "torchling-knowledge",
    sourceLabel: "private_disk",
    isPinnedHistoricalRevision: false,
    derivedPerm: "edit" as const,
    canDownload: true,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: true,
    scopeToken: "A".repeat(43),
    globalAclEpoch: 1,
    userAclEpoch: 1,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    contentUrl: `${prefix}content?rev=rev1`,
    annotationsUrl: `${prefix}annotations`,
    saveUrl: `${prefix}revisions`,
    wsRevokeChannel: {
      topic: "doc.acl:org:doc-wb:member:session",
      subscriptionToken: "B".repeat(43),
    },
    security_state: "verified",
  };
}

class MockSocket extends EventTarget {
  static last: MockSocket;
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  constructor() {
    super();
    MockSocket.last = this;
    queueMicrotask(() => {
      this.onopen?.();
      this.dispatchEvent(new Event("open"));
      this.onmessage?.({
        data: JSON.stringify({
          type: "subscribed",
          docId: "doc-wb",
          topic: "doc.acl:org:doc-wb:member:session",
        }),
      });
    });
  }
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

describe("WorkbenchSplitDocPane (Item #969 B3)", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubEnv("VITE_TORCHLING_V3", "1");
    i18n.load("en", {});
    i18n.activate("en");
    localStorage.clear();
    setViewportWidth(1440);
    vi.stubGlobal("WebSocket", MockSocket);
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/resolve-legacy")) return Response.json({ ok: true, docId: "doc-wb" });
      if (url.endsWith("/tickets")) return Response.json({ ok: true, ticket: makeDocTicket() });
      if (url.includes("/content")) return new Response("# 计划正文\n\n边聊边改");
      if (url.includes("/annotations")) return Response.json({ annotations: [] });
      if (url.includes("/insights/context")) {
        return Response.json({
          uid: "user-1",
          botId: "bot-main",
          assignmentId: null,
          spaceId: "space-personal",
          data: {
            conversationId: "thread-main",
            archivedMessageIds: [],
            roles: [],
            rules: [],
            active: [],
            archive: [],
            excluded: 0,
            goals: [],
            tasks: [],
            nodes: [],
            topics: [],
            audit: {
              source: "prepared",
              dynamicSkills: 0,
              constraints: 0,
              history: 1,
              memory: 0,
              system: 1,
            },
          },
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
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens chat ArtifactFileCard and FileCard in right split pane at >=1280px with zero composer flicker, and supports expand-modal / back-to-details / session-switch cleanup", async () => {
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

    let chatRenders = 0;
    const TrackedChat = memo(function TrackedChat() {
      chatRenders += 1;
      return (
        <div data-testid="chat-column">
          <ArtifactFileCard
            target={{ botId: "bot-main" }}
            artifactId="art-1"
            docId="doc-wb"
            space="space-personal"
            name="计划.md"
            mimeType="text/markdown"
            size={128}
          />
          <FileCard name="附件.md" size={64} docId="doc-wb" space="space-personal" />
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
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
    const rendersBeforeOpen = chatRenders;
    const observersBeforeOpen = resizeObserverConstructs;

    // Click ArtifactFileCard -> opens in right split pane without modal backdrop
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Preview 计划.md"]')!.click();
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(
        host.querySelector('[data-testid="workbench-split-doc-pane"] .ProseMirror'),
      ).toBeTruthy();
    });

    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeNull();
    expect(host.querySelector('hr[aria-label="调整右栏宽度"]')).toBeTruthy();

    // Chat column did NOT re-render when split doc opened!
    expect(chatRenders).toBe(rendersBeforeOpen);

    // Continue typing 12+ chars & Chinese IME in left composer while split doc is open
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[name="chat-message"]')!;
    let text = "";
    for (const ch of "SplitChat123") {
      text += ch;
      setTextareaValue(textarea, text);
    }
    act(() => {
      textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    });
    setTextareaValue(textarea, `${text}边聊边改`, false);
    act(() => {
      textarea.dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "边聊边改" }),
      );
    });
    expect(textarea.value).toBe("SplitChat123边聊边改");
    expect(resizeObserverConstructs).toBe(observersBeforeOpen);
    expect(resizeObserverDisconnects).toBe(0);

    // Click "全屏查看" -> transitions to modal dialog & restores details underneath
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          '[data-testid="workbench-split-doc-pane"] [aria-label="全屏查看"]',
        )!
        .click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.querySelector('[data-testid="doc-host"][aria-modal="true"]')).toBeTruthy();
    });
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeTruthy();

    // Close modal -> back to clean details
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[aria-label="关闭预览"]')!.click();
    });
    expect(document.querySelector('[data-testid="doc-host"]')).toBeNull();

    // Open via FileCard -> opens in split pane -> click "切回助手详情" -> restores details
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="预览 附件.md"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeTruthy();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="doc-pane-back-details"]')!.click();
    });
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeTruthy();

    // Open again, then switch session (botId/spaceId changes) -> auto-clears split pane
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Preview 计划.md"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeTruthy();
    });
    await act(async () => {
      root.render(renderWorkbench("space-personal:bot-other"));
    });
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
    expect(host.querySelector('[data-testid="details-placeholder"]')).toBeTruthy();

    // Open again, then trigger live workspace revocation -> auto-clears split pane
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Preview 计划.md"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeTruthy();
    });
    await act(async () => {
      announce("revoked", "conversation");
    });
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
  });

  it("falls back to native modal on narrow viewports (<1280px) without squeezing chat", async () => {
    setViewportWidth(390);
    let openResult: boolean | undefined;

    function Probe() {
      const pane = useWorkbenchDocPane();
      useEffect(() => {
        if (pane) {
          openResult = pane.openDoc({ name: "窄屏.md", size: 10, docId: "doc-wb" });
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
                <ArtifactFileCard
                  target={{ botId: "bot-main" }}
                  artifactId="art-narrow"
                  docId="doc-wb"
                  space="space-personal"
                  name="窄屏文档.md"
                  mimeType="text/markdown"
                  size={64}
                />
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
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();

    // Clicking ArtifactFileCard at 390px opens native modal directly
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="Preview 窄屏文档.md"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.querySelector('[data-testid="doc-host"][aria-modal="true"]')).toBeTruthy();
    });
    expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
  });

  it("transitions an open split pane to modal when viewport narrows below 1280px", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <MemoryRouter>
            <QueryClientProvider client={queryClient}>
              <PaneLayout>
                <WorkbenchDocPaneProvider enabled scopeKey="space-personal:bot-main">
                  <FileCard name="响应文档.md" size={64} docId="doc-wb" space="space-personal" />
                  <WorkbenchRightPaneHost>
                    <aside data-testid="details-placeholder">助手详情</aside>
                  </WorkbenchRightPaneHost>
                </WorkbenchDocPaneProvider>
              </PaneLayout>
            </QueryClientProvider>
          </MemoryRouter>
        </I18nProvider>,
      );
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('button[aria-label="预览 响应文档.md"]')!.click();
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeTruthy();
    });

    // Shrink viewport to 900px (<1280px) -> right split pane yields and opens modal instead
    await act(async () => {
      setViewportWidth(900);
      window.dispatchEvent(new Event("resize"));
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeNull();
      expect(document.querySelector('[data-testid="doc-host"][aria-modal="true"]')).toBeTruthy();
    });
  });

  it("opens session files in WorkbenchDetails directly in right split pane at >=1280px", async () => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const bot = {
      id: "bot-main",
      spaceId: "space-personal",
      threadId: "thread-main",
      name: "小炬",
      color: "gray",
      description: "",
      instructions: "",
      createdAt: "2026-12-20T00:00:00Z",
      updatedAt: "2026-12-25T00:00:00Z",
    } as Bot;
    const snap = {
      botId: "bot-main",
      threadId: "thread-main",
      messages: [
        {
          id: "m1",
          threadId: "thread-main",
          role: "bot",
          blocks: [
            {
              kind: "file",
              artifactId: "art-session-1",
              name: "会话纪要.md",
              mimeType: "text/markdown",
              size: 48,
            },
          ],
        },
      ],
      olderCursor: null,
      cursor: 1,
      run: null,
    } as unknown as ThreadSnapshot;

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <MemoryRouter>
            <QueryClientProvider client={queryClient}>
              <QueryUserProvider value="user-1">
                <SpaceRpcProvider spaceId="space-personal">
                  <PaneLayout>
                    <WorkbenchDocPaneProvider enabled scopeKey="space-personal:bot-main">
                      <WorkbenchRightPaneHost>
                        <WorkbenchDetails
                          bot={bot}
                          read={{
                            botId: "bot-main",
                            spaceId: "space-personal",
                            threadId: "thread-main",
                            status: "ready",
                          }}
                          snapshot={snap}
                          peers={[bot]}
                          openPeer={vi.fn()}
                        />
                      </WorkbenchRightPaneHost>
                    </WorkbenchDocPaneProvider>
                  </PaneLayout>
                </SpaceRpcProvider>
              </QueryUserProvider>
            </QueryClientProvider>
          </MemoryRouter>
        </I18nProvider>,
      );
    });

    // Switch to Context tab to see 会话文件 (Base UI Tabs activates on pointerDown/click)
    const contextTab = [...host.querySelectorAll<HTMLButtonElement>('button[role="tab"]')].find(
      (b) => b.textContent?.includes("上下文"),
    )!;
    await act(async () => {
      contextTab.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      contextTab.click();
    });

    const fileLink = await vi.waitFor(async () => {
      await act(async () => {});
      const link = [...host.querySelectorAll<HTMLAnchorElement>("a")].find((a) =>
        a.textContent?.includes("会话纪要.md"),
      );
      expect(link).toBeTruthy();
      return link!;
    });

    await act(async () => {
      fileLink.click();
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector('[data-testid="workbench-split-doc-pane"]')).toBeTruthy();
    });
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
  });
});
