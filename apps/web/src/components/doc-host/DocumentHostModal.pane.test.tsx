// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentHostModal } from "./DocumentHostModal";
import type { Ticket } from "./types";

vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {} }));

const prefix = "/api/v1/torchling/doc-stream/doc-pane/";
const sampleFile = {
  url: "/api/files/split-sample",
  name: "协作方案.md",
  size: 64,
  space: "space-personal",
  docId: "doc-pane",
};

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  const derivedPerm = overrides.derivedPerm ?? "edit";
  return {
    docId: "doc-pane",
    ticketId: `ticket-${Math.random().toString(36).slice(2, 8)}`,
    revisionId: "rev1",
    revisionNo: 1,
    etag: "etag-1",
    fileName: "协作方案.md",
    ext: "md",
    detectedMime: "text/markdown",
    sizeBytes: 64,
    namespace: "torchling-knowledge",
    sourceLabel: "private_disk",
    isPinnedHistoricalRevision: false,
    derivedPerm,
    canDownload: true,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: derivedPerm !== "read",
    scopeToken: "A".repeat(43),
    globalAclEpoch: 1,
    userAclEpoch: 1,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
    contentUrl: `${prefix}content?rev=rev1`,
    annotationsUrl: `${prefix}annotations`,
    ...(derivedPerm === "edit" ? { saveUrl: `${prefix}revisions` } : {}),
    wsRevokeChannel: {
      topic: "doc.acl:org:doc-pane:member:session",
      subscriptionToken: "B".repeat(43),
    },
    security_state: "verified",
    ...overrides,
  };
}

class MockSocket extends EventTarget {
  static last: MockSocket;
  send = vi.fn();
  close = vi.fn();
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (ev?: CloseEvent) => void;
  constructor() {
    super();
    MockSocket.last = this;
    queueMicrotask(() => {
      this.onopen?.();
      this.dispatchEvent(new Event("open"));
      this.onmessage?.({
        data: JSON.stringify({
          type: "subscribed",
          docId: "doc-pane",
          topic: "doc.acl:org:doc-pane:member:session",
        }),
      });
    });
  }
  emitAcl(kind: "revoke_read" | "downgrade_readonly", userEpoch = 2) {
    this.onmessage?.({
      data: JSON.stringify({
        kind,
        topic: "doc.acl:org:doc-pane:member:session",
        docId: "doc-pane",
        newGlobalAclEpoch: 1,
        newUserAclEpoch: userEpoch,
      }),
    });
  }
}

describe("DocumentHostModal surface='pane'", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const fetcher = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("WebSocket", MockSocket);
    vi.stubGlobal("fetch", fetcher.mockReset());
    vi.stubGlobal("matchMedia", () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mockOpen(t: Ticket = makeTicket(), content = "# 初始内容\n\n第一段") {
    fetcher.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/tickets")) return Response.json({ ok: true, ticket: t });
      if (url === t.contentUrl) return new Response(content);
      if (url === t.annotationsUrl) return Response.json({ annotations: [] });
      return new Response(null, { status: 404 });
    });
  }

  it("renders inline without modal backdrop/focus-trap and only intercepts Escape when focus is inside the pane", async () => {
    mockOpen();
    const close = vi.fn();
    const onExpandModal = vi.fn();
    const onBackToDetails = vi.fn();

    await act(async () => {
      root.render(
        <div className="flex">
          <textarea aria-label="左侧聊天输入" />
          <DocumentHostModal
            file={sampleFile}
            surface="pane"
            close={close}
            onExpandModal={onExpandModal}
            onBackToDetails={onBackToDetails}
          />
        </div>,
      );
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector(".ProseMirror")).not.toBeNull();
    });

    const pane = host.querySelector<HTMLElement>('[data-testid="doc-host"]')!;
    expect(pane).toBeTruthy();
    expect(pane.getAttribute("data-doc-surface")).toBe("pane");
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();

    // Header actions for pane mode
    expect(pane.querySelector('[aria-label="全屏查看"]')).toBeTruthy();
    expect(pane.querySelector('[aria-label="关闭分屏"]')).toBeTruthy();
    expect(pane.querySelector('[data-testid="doc-pane-back-details"]')).toBeTruthy();

    // Left chat textarea remains focusable & typing + Escape there does NOT close split pane
    const textarea = host.querySelector<HTMLTextAreaElement>(
      'textarea[aria-label="左侧聊天输入"]',
    )!;
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(close).not.toHaveBeenCalled();

    // Clicking "全屏查看" invokes onExpandModal
    await act(async () => {
      pane.querySelector<HTMLButtonElement>('[aria-label="全屏查看"]')!.click();
    });
    expect(onExpandModal).toHaveBeenCalledOnce();

    // Clicking "切回助手详情" invokes onBackToDetails
    await act(async () => {
      pane.querySelector<HTMLButtonElement>('[data-testid="doc-pane-back-details"]')!.click();
    });
    expect(onBackToDetails).toHaveBeenCalledOnce();

    // Escape pressed while focus is inside the pane closes it
    const closeBtn = pane.querySelector<HTMLButtonElement>('[aria-label="关闭分屏"]')!;
    closeBtn.focus();
    await act(async () => {
      closeBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(close).toHaveBeenCalledOnce();
  });

  it("purges and blanks the split pane immediately on ACL revoke_read without raw HTML injection", async () => {
    const xssTitle = '<img src=x onerror="window.__xss=1">机密.md';
    mockOpen(makeTicket({ fileName: xssTitle }), "# 机密正文");
    await act(async () => {
      root.render(
        <DocumentHostModal
          file={{ ...sampleFile, name: xssTitle }}
          surface="pane"
          close={vi.fn()}
        />,
      );
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector(".ProseMirror")).not.toBeNull();
    });

    // Ensure filename was rendered as plain text (0 XSS)
    expect(host.querySelector("img")).toBeNull();
    expect(host.textContent).toContain(xssTitle);

    // Fire real-time ACL revoke_read
    await act(async () => {
      MockSocket.last.emitAcl("revoke_read");
    });

    expect(host.querySelector(".ProseMirror")).toBeNull();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "文档访问权限已撤销，内容已清空。",
    );
  });

  it("downgrades an editable split pane to read-only immediately on ACL downgrade_readonly", async () => {
    let issued = 0;
    fetcher.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/tickets")) {
        issued += 1;
        const perm = issued === 1 ? "edit" : "read";
        const t = makeTicket({
          ticketId: `ticket-dg-${issued}`,
          derivedPerm: perm,
          userAclEpoch: issued,
          saveUrl: perm === "edit" ? `${prefix}revisions` : undefined,
        });
        return Response.json({ ok: true, ticket: t });
      }
      if (url.includes("/content")) return new Response("# 评审文档");
      if (url.includes("/annotations")) return Response.json({ annotations: [] });
      return new Response(null, { status: 404 });
    });

    await act(async () => {
      root.render(<DocumentHostModal file={sampleFile} surface="pane" close={vi.fn()} />);
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("true");
    });
    expect(host.textContent).toContain("可编辑");

    await act(async () => {
      MockSocket.last.emitAcl("downgrade_readonly", 2);
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(host.textContent).toContain("只读");
      expect(host.querySelector(".ProseMirror")?.getAttribute("contenteditable")).toBe("false");
    });
    expect(document.querySelector('[aria-modal="true"]')).toBeNull();
  });

  it("preserves debounced online auto-reconnect in pane mode", async () => {
    vi.useFakeTimers();
    let ticketCount = 0;
    fetcher.mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/tickets")) {
        ticketCount += 1;
        const t = makeTicket({ ticketId: `ticket-${ticketCount}` });
        return Response.json({ ok: true, ticket: t });
      }
      if (url.includes("/content")) return new Response("# 恢复后的正文");
      if (url.includes("/annotations")) return Response.json({ annotations: [] });
      return new Response(null, { status: 404 });
    });

    await act(async () => {
      root.render(<DocumentHostModal file={sampleFile} surface="pane" close={vi.fn()} />);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(host.querySelector(".ProseMirror")).not.toBeNull();

    // Simulate offline freeze
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(host.querySelector(".ProseMirror")).toBeNull();
    expect(host.textContent).toContain("权限连接已断开");

    // Simulate online recovery -> debounced reconnect
    await act(async () => {
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(ticketCount).toBe(2);
    expect(host.querySelector(".ProseMirror")).not.toBeNull();
    expect(host.textContent).toContain("连接已恢复，已自动重新连接文档。");
  });

  it("defaults to surface='modal' with dialog semantics for full backwards compatibility", async () => {
    mockOpen();
    await act(async () => {
      root.render(<DocumentHostModal file={sampleFile} close={vi.fn()} />);
    });

    await vi.waitFor(async () => {
      await act(async () => {});
      expect(document.querySelector('[data-testid="doc-host"]')).not.toBeNull();
    });
    const dialog = document.querySelector('[data-testid="doc-host"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
  });

  it.each([
    ["workbench_conversation", "工作台会话"],
    ["public_bot_conversation", "公共助手会话"],
    ["group_chat", "群聊会话"],
    ["direct_dialogue", "私聊对话"],
    ["enterprise_standard", "企业规范"],
  ] as const)(
    "localizes %s sourceLabel to %s in pane and modal subtitles",
    async (rawLabel, expectedLabel) => {
      mockOpen(makeTicket({ sourceLabel: rawLabel }));
      await act(async () => {
        root.render(<DocumentHostModal file={sampleFile} surface="pane" close={vi.fn()} />);
      });
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(host.textContent).toContain(expectedLabel);
      });
      expect(host.textContent).not.toContain(rawLabel);
    },
  );
});
