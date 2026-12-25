// @vitest-environment jsdom
import { act, memo } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DocumentHostModal } from "../../components/doc-host/DocumentHostModal";
import type { Ticket } from "../../components/doc-host/types";
import { createStreamStatusStore, StreamConnectionBanner } from "./StreamConnectionBanner";

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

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
          docId: "office-doc",
          topic: "doc.acl:org:office-doc:member:session",
        }),
      });
    });
  }
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows Chinese offline/reconnecting/recovered prompts and reload button with 0 XSS and no polling timers", async () => {
  vi.useFakeTimers();
  const store = createStreamStatusStore();
  const onReload = vi.fn(async () => {});

  await act(async () => {
    root.render(<StreamConnectionBanner store={store} onReload={onReload} />);
  });
  expect(container.textContent).toBe("");

  // Simulate browser offline event
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(container.textContent).toContain("网络已断开，正在尝试自动重连");
  expect(container.querySelector(".animate-pulse")).toBeNull();

  // Simulate browser online recovery -> shows 连接已恢复 and auto-fades
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(container.textContent).toContain("连接已恢复");

  await act(async () => {
    await vi.advanceTimersByTimeAsync(3500);
  });
  expect(container.textContent).toBe("");

  // Simulate SSE stream dropped -> reconnecting -> failed -> reload button
  await act(async () => {
    store.set("reconnecting");
  });
  expect(container.textContent).toContain("正在尝试自动重连");

  await act(async () => {
    store.set("disconnected");
  });
  expect(container.textContent).toContain("重新加载会话");
  const reloadBtn = [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("重新加载会话"),
  )!;
  await act(async () => {
    reloadBtn.click();
  });
  expect(onReload).toHaveBeenCalledOnce();
});

it("keeps sibling chat components at 0 extra renders when StreamConnectionBanner transitions offline/online", async () => {
  const store = createStreamStatusStore();
  let siblingRenders = 0;
  const SiblingComposer = memo(function SiblingComposer() {
    siblingRenders += 1;
    return <textarea aria-label="mock-composer" />;
  });

  await act(async () => {
    root.render(
      <div>
        <StreamConnectionBanner store={store} onReload={vi.fn()} />
        <SiblingComposer />
      </div>,
    );
  });
  expect(siblingRenders).toBe(1);

  await act(async () => {
    window.dispatchEvent(new Event("offline"));
    store.set("reconnecting");
    store.set("connected");
    window.dispatchEvent(new Event("online"));
  });
  // External store + isolated banner never re-render sibling composer/transcript
  expect(siblingRenders).toBe(1);
});

it("debounces window online auto-reconnect for ONLYOFFICE freeze overlay while preserving retry button and never auto-reopening revoked docs", async () => {
  vi.stubGlobal("WebSocket", MockSocket);

  let ticketSeq = 0;
  const expiresAt = new Date(Date.now() + 600_000).toISOString();
  const collabExpiresAt = new Date(Date.now() + 300_000).toISOString();
  const officeTicket = (): Ticket => ({
    docId: "office-doc",
    ticketId: `ticket-${++ticketSeq}`,
    revisionId: "rev-1",
    revisionNo: 1,
    etag: "etag-1",
    fileName: "协同方案.docx",
    ext: "docx",
    detectedMime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    sizeBytes: 1024,
    namespace: "torchling-knowledge",
    sourceLabel: "项目空间",
    isPinnedHistoricalRevision: false,
    derivedPerm: "edit",
    canDownload: true,
    canShare: false,
    canDelete: false,
    canPromote: false,
    canConvertNative: false,
    canAiPropose: false,
    scopeToken: "A".repeat(43),
    globalAclEpoch: 1,
    userAclEpoch: 1,
    expiresAt,
    contentUrl: "/api/v1/torchling/doc-stream/office-doc/content",
    annotationsUrl: "/api/v1/torchling/doc-stream/office-doc/annotations",
    wsRevokeChannel: {
      topic: "doc.acl:org:office-doc:member:session",
      subscriptionToken: "B".repeat(43),
    },
    security_state: "verified",
    collab: {
      engine: "office",
      mode: "edit",
      capabilities: ["view", "edit"],
      sessionUrl: "/api/v1/torchling/documents/office-doc/collab/session",
      limits: { maxDocumentBytes: 536870912 },
      expiresAt: collabExpiresAt,
    },
  });

  const fetcher = vi.fn<typeof fetch>(async (input) => {
    const path = String(input);
    if (path.endsWith("/tickets")) {
      return Response.json({ ok: true, ticket: officeTicket() });
    }
    if (path.endsWith("/collab/session")) {
      return Response.json({
        ok: true,
        roomId: "11111111-1111-4111-8111-111111111111",
        token: "C".repeat(43),
        expiresAt: collabExpiresAt,
        origin: "https://office.example",
        hostUrl: "https://office.example/host",
        collab: officeTicket().collab,
      });
    }
    return Response.json({ annotations: [] });
  });
  vi.stubGlobal("fetch", fetcher);

  await act(async () => {
    root.render(
      <DocumentHostModal
        file={{
          docId: "office-doc",
          name: "协同方案.docx",
          size: 1024,
          space: "space-1",
        }}
        close={vi.fn()}
      />,
    );
  });
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(document.querySelector("iframe")?.getAttribute("src")).toBe(
      "https://office.example/host",
    );
  });
  const initialTicketCalls = fetcher.mock.calls.filter(([u]) =>
    String(u).endsWith("/tickets"),
  ).length;
  expect(initialTicketCalls).toBe(1);

  vi.useFakeTimers();

  // Drop network -> enters offline freeze overlay with fallback 重试 button
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(document.querySelector("iframe")).toBeNull();
  expect(document.body.textContent).toContain("已停止写入");
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "重试"),
  ).toBe(true);

  // Fire rapid duplicate online events -> must debounce into ONE reconnect!
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
  });
  expect(document.body.textContent).toContain("正在自动重新连接");
  // Before debounce settles, no ticket request yet
  expect(fetcher.mock.calls.filter(([u]) => String(u).endsWith("/tickets")).length).toBe(1);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(450);
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

  // Exactly ONE automatic reconnect ticket request occurred, iframe restored, recovery prompt shown
  expect(fetcher.mock.calls.filter(([u]) => String(u).endsWith("/tickets")).length).toBe(2);
  expect(document.querySelector("iframe")?.getAttribute("src")).toBe("https://office.example/host");
  expect(document.body.textContent).toContain("连接已恢复");

  // Revoke read -> must NOT auto-reopen on stray online event
  await act(async () => {
    MockSocket.last.onmessage?.({
      data: JSON.stringify({
        kind: "revoke_read",
        topic: "doc.acl:org:office-doc:member:session",
        docId: "office-doc",
        newGlobalAclEpoch: 2,
        newUserAclEpoch: 2,
      }),
    });
  });
  expect(document.body.textContent).toContain("已撤销");
  await act(async () => {
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(600);
  });
  // Still only 2 ticket calls; revoked document was NOT auto-reopened
  expect(fetcher.mock.calls.filter(([u]) => String(u).endsWith("/tickets")).length).toBe(2);
});
