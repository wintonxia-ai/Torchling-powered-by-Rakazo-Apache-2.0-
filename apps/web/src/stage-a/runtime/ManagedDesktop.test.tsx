// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { Bot } from "./harness-schemas";
import {
  DESKTOP_IME_COMMIT_ACK_MESSAGE,
  DESKTOP_IME_COMMIT_MESSAGE,
  DESKTOP_IME_STATE_MESSAGE,
  DesktopScreen,
  ManagedDesktop,
  ManagedDesktops,
} from "./ManagedDesktop";

const mockedRpc = vi.hoisted(() => ({
  status: vi.fn(),
  setComputer: vi.fn(),
  boot: vi.fn(),
}));

vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  rpcForSpace: () => ({
    computer: {
      status: mockedRpc.status,
      boot: mockedRpc.boot,
    },
    bots: {
      setComputer: mockedRpc.setComputer,
    },
  }),
}));

describe("DesktopScreen", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("opens at 92vw x 88vh (max 1600px) in read-only watch mode with sandboxed full-bleed iframe", async () => {
    const loadScreenUrl = vi.fn(async () => ({ url: "/novnc/session/view/ticket-view/vnc.html" }));
    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          preview
          loadScreenUrl={loadScreenUrl}
          close={vi.fn()}
        />,
      );
      await flush();
    });

    expect(loadScreenUrl).toHaveBeenCalledWith(
      { botId: "bot-1", viewOnly: true, preview: true },
      expect.anything(),
    );

    const modal = document.querySelector<HTMLElement>('[data-testid="managed-desktop-modal"]')!;
    expect(modal).toBeTruthy();
    expect(modal.getAttribute("data-torchling-modal")).toBe("desktop");
    expect(modal.style.width).toBe("min(92vw, 1600px)");
    expect(modal.style.height).toBe("88vh");
    expect(modal.getAttribute("data-full-screen")).toBe("false");

    const status = document.querySelector('[data-testid="desktop-control-status"]');
    expect(status?.textContent).toBe("只读旁观中");

    const iframe = document.querySelector<HTMLIFrameElement>(
      '[data-testid="managed-desktop-iframe"]',
    )!;
    expect(iframe).toBeTruthy();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock");
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.className).not.toContain("aspect-video");
  });

  it("toggles fullscreen with browser Fullscreen API and falls back cleanly when unavailable", async () => {
    const loadScreenUrl = vi.fn(async () => ({ url: "/novnc/session/view/ticket-view/vnc.html" }));
    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          loadScreenUrl={loadScreenUrl}
          close={vi.fn()}
        />,
      );
      await flush();
    });

    const modal = document.querySelector<HTMLElement>('[data-testid="managed-desktop-modal"]')!;
    const requestFullscreen = vi.fn(async () => {
      throw new Error("Fullscreen blocked");
    });
    Object.defineProperty(modal, "requestFullscreen", {
      value: requestFullscreen,
      configurable: true,
    });

    const toggle = document.querySelector<HTMLButtonElement>(
      '[data-testid="desktop-fullscreen-toggle"]',
    )!;
    expect(toggle.textContent).toContain("全屏");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      toggle.click();
      await flush();
    });

    expect(requestFullscreen).toHaveBeenCalledOnce();
    expect(modal.getAttribute("data-full-screen")).toBe("true");
    expect(modal.style.width).toBe("100vw");
    expect(modal.style.height).toBe("100dvh");
    expect(toggle.textContent).toContain("退出全屏");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");

    await act(async () => {
      toggle.click();
      await flush();
    });

    expect(modal.getAttribute("data-full-screen")).toBe("false");
    expect(modal.style.width).toBe("min(92vw, 1600px)");
    expect(modal.style.height).toBe("88vh");
    expect(toggle.textContent).toContain("全屏");
  });

  it("hands control from read-only watch to interactive takeover and returns control to the assistant", async () => {
    const loadScreenUrl = vi.fn(async (input: { viewOnly?: boolean }) => ({
      url: input.viewOnly
        ? "/novnc/session/view/ticket-view/vnc.html"
        : "/novnc/session/control/ticket-ctrl/vnc.html",
    }));
    const takeover = vi.fn(async () => ({
      leaseId: "lease-42",
      expiresAt: "2026-12-25T10:30:00Z",
    }));
    const release = vi.fn(async () => ({ ok: true as const }));
    const heartbeat = vi.fn(async () => ({ ok: true as const }));
    const onControlChange = vi.fn();

    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          preview
          canControl
          loadScreenUrl={loadScreenUrl}
          takeover={takeover}
          release={release}
          heartbeat={heartbeat}
          onControlChange={onControlChange}
          close={vi.fn()}
        />,
      );
      await flush();
    });

    const controlBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="desktop-control-toggle"]',
    )!;
    expect(controlBtn.textContent).toContain("接管控制");
    expect(document.querySelector('[data-testid="desktop-control-status"]')?.textContent).toBe(
      "只读旁观中",
    );
    expect(document.querySelector('[data-testid="desktop-control-banner"]')).toBeNull();

    // Take interactive control
    await act(async () => {
      controlBtn.click();
      await flush();
    });

    expect(takeover).toHaveBeenCalledWith({ botId: "bot-1" });
    expect(loadScreenUrl).toHaveBeenLastCalledWith(
      { botId: "bot-1", viewOnly: false, preview: false },
      expect.anything(),
    );
    expect(onControlChange).toHaveBeenLastCalledWith(true);
    expect(document.querySelector('[data-testid="desktop-control-status"]')?.textContent).toBe(
      "人工接管中",
    );
    expect(controlBtn.textContent).toContain("交还助手");
    expect(document.querySelector('[data-testid="desktop-control-banner"]')?.textContent).toContain(
      "助手已暂停操作并避让",
    );
    expect(
      document.querySelector<HTMLIFrameElement>('[data-testid="managed-desktop-iframe"]')?.src,
    ).toContain("/novnc/session/control/ticket-ctrl/vnc.html");

    // Return control to assistant
    await act(async () => {
      controlBtn.click();
      await flush();
    });

    expect(release).toHaveBeenCalledWith({
      botId: "bot-1",
      reason: "done",
      leaseId: "lease-42",
    });
    expect(loadScreenUrl).toHaveBeenLastCalledWith(
      { botId: "bot-1", viewOnly: true, preview: true },
      expect.anything(),
    );
    expect(onControlChange).toHaveBeenLastCalledWith(false);
    expect(document.querySelector('[data-testid="desktop-control-status"]')?.textContent).toBe(
      "只读旁观中",
    );
    expect(controlBtn.textContent).toContain("接管控制");
  });

  it("automatically releases an active control lease on unmount and hides takeover when canControl is false", async () => {
    const loadScreenUrl = vi.fn(async (input: { viewOnly?: boolean }) => ({
      url: input.viewOnly
        ? "/novnc/session/view/ticket-view/vnc.html"
        : "/novnc/session/control/ticket-ctrl/vnc.html",
    }));
    const takeover = vi.fn(async () => ({
      leaseId: "lease-99",
      expiresAt: "2026-12-25T10:30:00Z",
    }));
    const release = vi.fn(async () => ({ ok: true as const }));

    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          canControl={false}
          loadScreenUrl={loadScreenUrl}
          takeover={takeover}
          release={release}
          close={vi.fn()}
        />,
      );
      await flush();
    });
    expect(document.querySelector('[data-testid="desktop-control-toggle"]')).toBeNull();

    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          canControl
          loadScreenUrl={loadScreenUrl}
          takeover={takeover}
          release={release}
          close={vi.fn()}
        />,
      );
      await flush();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="desktop-control-toggle"]')!.click();
      await flush();
    });
    expect(takeover).toHaveBeenCalledOnce();

    await act(async () => {
      root.unmount();
      await flush();
    });
    expect(release).toHaveBeenCalledWith({
      botId: "bot-1",
      reason: "done",
      leaseId: "lease-99",
    });
  });

  it("W3B2-BING-04: keeps noVNC iframe connected and preserves takeover lease when RPC callback identities change across re-renders", async () => {
    const loadSpy = vi.fn(async (input: { viewOnly?: boolean }) => ({
      url: input.viewOnly
        ? "/novnc/session/view/ticket-view/vnc.html"
        : "/novnc/session/control/ticket-ctrl/vnc.html",
    }));
    const takeoverSpy = vi.fn(async () => ({
      leaseId: "lease-keep",
      expiresAt: "2026-12-25T10:30:00Z",
    }));
    const releaseSpy = vi.fn(async () => ({ ok: true as const }));

    const renderScreen = (rev: number) =>
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          preview
          canControl
          loadScreenUrl={(input) => {
            void rev;
            return loadSpy(input);
          }}
          takeover={() => {
            void rev;
            return takeoverSpy();
          }}
          release={() => {
            void rev;
            return releaseSpy();
          }}
          close={vi.fn()}
        />,
      );

    await act(async () => {
      renderScreen(1);
      await flush();
    });
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="managed-desktop-iframe"]')).toBeTruthy();

    // Parent re-render with fresh Proxy-style callbacks must NOT reset frame back to "正在连接桌面…".
    await act(async () => {
      renderScreen(2);
      await flush();
    });
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="managed-desktop-iframe"]')).toBeTruthy();

    // Takeover lease must NOT be prematurely released by a subsequent parent re-render.
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="desktop-control-toggle"]')!.click();
      await flush();
    });
    expect(takeoverSpy).toHaveBeenCalledTimes(1);
    expect(loadSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      renderScreen(3);
      await flush();
    });
    expect(releaseSpy).not.toHaveBeenCalled();
    expect(loadSpy).toHaveBeenCalledTimes(2);
    expect(document.querySelector('[data-testid="desktop-control-status"]')?.textContent).toBe(
      "人工接管中",
    );
  });

  it("opens parent-native Chinese IME bar in takeover mode, respects IME composition, sends via computer.input, and never resets iframe or closes modal on Esc", async () => {
    const loadScreenUrl = vi.fn(async (input: { viewOnly?: boolean }) => ({
      url: input.viewOnly
        ? "/novnc/session/view/ticket-view/embed.html"
        : "/novnc/session/control/ticket-ctrl/embed.html",
    }));
    const takeover = vi.fn(async () => ({
      leaseId: "lease-ime-1",
      expiresAt: "2026-12-25T10:30:00Z",
    }));
    const release = vi.fn(async () => ({ ok: true as const }));
    const sendInput = vi.fn(async () => ({ ok: true as const }));
    const close = vi.fn();

    const setNativeInputValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          preview
          canControl
          loadScreenUrl={loadScreenUrl}
          takeover={takeover}
          release={release}
          sendInput={sendInput}
          close={close}
        />,
      );
      await flush();
    });

    // Read-only watch mode must NOT show the 中文输入 toggle button or IME bar.
    expect(document.querySelector('[data-testid="desktop-ime-toggle-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="desktop-ime-bar"]')).toBeNull();

    // Enter interactive takeover mode.
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="desktop-control-toggle"]')!.click();
      await flush();
    });
    expect(loadScreenUrl).toHaveBeenCalledTimes(2);

    const header = document.querySelector<HTMLElement>('[data-testid="managed-desktop-header"]')!;
    const imeBtn = header.querySelector<HTMLButtonElement>(
      '[data-testid="desktop-ime-toggle-btn"]',
    )!;
    expect(imeBtn).toBeTruthy();
    expect(imeBtn.textContent).toContain("中文输入");
    expect(imeBtn.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector('[data-testid="desktop-ime-bar"]')).toBeNull();

    const iframeBefore = document.querySelector<HTMLIFrameElement>(
      '[data-testid="managed-desktop-iframe"]',
    )!;

    // Clicking 中文输入 immediately reveals the parent-native IME bar right inside the modal
    // (above the noVNC iframe, never clipped or gated by opaque sandbox postMessage).
    await act(async () => {
      imeBtn.click();
      await flush();
    });
    expect(imeBtn.getAttribute("aria-pressed")).toBe("true");
    expect(imeBtn.getAttribute("aria-expanded")).toBe("true");

    const imeBar = document.querySelector<HTMLElement>('[data-testid="desktop-ime-bar"]')!;
    const imeInput = document.querySelector<HTMLInputElement>('[data-testid="desktop-ime-input"]')!;
    const imeSendBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="desktop-ime-send-btn"]',
    )!;
    expect(imeBar).toBeTruthy();
    expect(imeInput).toBeTruthy();
    expect(document.activeElement).toBe(imeInput);
    expect(imeSendBtn.disabled).toBe(true);

    // Enter during IME composition (e.g. Sogou / WeChat / Pinyin) must NOT prematurely submit.
    await act(async () => {
      imeInput.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      setNativeInputValue(imeInput, "nihao");
      imeInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await flush();
    });
    expect(sendInput).not.toHaveBeenCalled();
    expect(imeInput.value).toBe("nihao");

    // Enter after compositionend sends Chinese text via controlled computer.input RPC and clears input.
    await act(async () => {
      imeInput.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      setNativeInputValue(imeInput, "你好，云电脑！");
      imeInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await flush();
    });
    expect(sendInput).toHaveBeenCalledWith({
      botId: "bot-1",
      kind: "clipboard",
      payload: { text: "你好，云电脑！" },
    });
    expect(imeInput.value).toBe("");

    // Anti-flicker regression: typing & sending MUST NOT reload screenUrl, remount iframe, or release lease.
    expect(loadScreenUrl).toHaveBeenCalledTimes(2);
    expect(release).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="managed-desktop-iframe"]')).toBe(iframeBefore);

    // Pressing Escape inside the IME input closes only the IME bar and MUST NOT close the desktop modal.
    await act(async () => {
      imeInput.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      await flush();
    });
    expect(document.querySelector('[data-testid="desktop-ime-bar"]')).toBeNull();
    expect(imeBtn.getAttribute("aria-pressed")).toBe("false");
    expect(close).not.toHaveBeenCalled();

    // Alt+I toggles the parent IME bar back open.
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          altKey: true,
          code: "KeyI",
          key: "i",
          bubbles: true,
          cancelable: true,
        }),
      );
      await flush();
    });
    expect(document.querySelector('[data-testid="desktop-ime-bar"]')).toBeTruthy();

    // Returning control hides both the button and the IME bar.
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="desktop-control-toggle"]')!.click();
      await flush();
    });
    expect(document.querySelector('[data-testid="desktop-ime-toggle-btn"]')).toBeNull();
    expect(document.querySelector('[data-testid="desktop-ime-bar"]')).toBeNull();
  });

  it("falls back to iframe desktop-ime commit postMessage when computer.input fails and strictly validates origin, source & ack schema", async () => {
    const loadScreenUrl = vi.fn(async (input: { viewOnly?: boolean }) => ({
      url: input.viewOnly
        ? "/novnc/session/view/ticket-view/embed.html"
        : "/novnc/session/control/ticket-ctrl/embed.html",
    }));
    const takeover = vi.fn(async () => ({
      leaseId: "lease-ime-2",
      expiresAt: "2026-12-25T10:30:00Z",
    }));
    const sendInput = vi.fn(async () => {
      throw new Error("RPC input unavailable");
    });

    const setNativeInputValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };

    await act(async () => {
      root.render(
        <DesktopScreen
          spaceId="home"
          botId="bot-1"
          preview
          canControl
          loadScreenUrl={loadScreenUrl}
          takeover={takeover}
          sendInput={sendInput}
          close={vi.fn()}
        />,
      );
      await flush();
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="desktop-control-toggle"]')!.click();
      await flush();
    });

    const imeBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="desktop-ime-toggle-btn"]',
    )!;
    const iframe = document.querySelector<HTMLIFrameElement>(
      '[data-testid="managed-desktop-iframe"]',
    )!;
    const postMessageSpy = vi.fn();
    const fakeContentWindow = { postMessage: postMessageSpy } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", {
      value: fakeContentWindow,
      configurable: true,
    });

    await act(async () => {
      imeBtn.click();
      await flush();
    });

    // Malicious cross-origin, wrong-source, arbitrary-string, or extra-key state messages MUST be rejected.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: fakeContentWindow,
          data: { type: DESKTOP_IME_STATE_MESSAGE, open: false },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: window,
          data: { type: DESKTOP_IME_STATE_MESSAGE, open: false },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: fakeContentWindow,
          data: "javascript:alert(1)",
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          source: fakeContentWindow,
          data: { type: DESKTOP_IME_STATE_MESSAGE, open: false, extra: "injected" },
        }),
      );
    });
    expect(imeBtn.getAttribute("aria-pressed")).toBe("true");

    // Type Chinese and click "发送到云电脑": backend input rejects -> falls back to iframe postMessage commit.
    const imeInput = document.querySelector<HTMLInputElement>('[data-testid="desktop-ime-input"]')!;
    const imeSendBtn = document.querySelector<HTMLButtonElement>(
      '[data-testid="desktop-ime-send-btn"]',
    )!;
    await act(async () => {
      setNativeInputValue(imeInput, "炬灵中文测试");
      imeSendBtn.click();
      await flush();
    });

    expect(sendInput).toHaveBeenCalledOnce();
    const commitCall = postMessageSpy.mock.calls.find(
      (call) => (call[0] as { type?: string })?.type === DESKTOP_IME_COMMIT_MESSAGE,
    );
    expect(commitCall).toBeTruthy();
    const commitPayload = commitCall![0] as {
      type: string;
      text: string;
      requestId: string;
    };
    expect(commitPayload.text).toBe("炬灵中文测试");
    expect(commitCall![1]).toBe("*");

    // Evil origin or wrong-source commit ack MUST be ignored.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: fakeContentWindow,
          data: {
            type: DESKTOP_IME_COMMIT_ACK_MESSAGE,
            ok: true,
            count: 6,
            requestId: commitPayload.requestId,
          },
        }),
      );
      await flush();
    });
    expect(imeInput.value).toBe("炬灵中文测试");

    // Valid opaque-sandbox ("null" origin) commit ack from iframe.contentWindow clears input cleanly.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: fakeContentWindow,
          data: {
            type: DESKTOP_IME_COMMIT_ACK_MESSAGE,
            ok: true,
            count: 6,
            requestId: commitPayload.requestId,
          },
        }),
      );
      await flush();
    });
    expect(imeInput.value).toBe("");
    expect(document.querySelector('[data-testid="desktop-ime-error"]')).toBeNull();
  });
});

function makeHarnessBot(overrides: Partial<Bot> = {}): Bot {
  return {
    botId: "bot-main",
    name: "私人主助手",
    spaceId: "home",
    spaceKind: "private",
    groupTitle: "我的私人 Bot",
    job: null,
    color: null,
    avatar: null,
    revision: 1,
    binding: null,
    ...overrides,
  };
}

describe("ManagedDesktop cache sync and main bot badge", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockedRpc.status.mockReset();
    mockedRpc.setComputer.mockReset();
    mockedRpc.boot.mockReset();
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("invalidates workbench-computer-status and thread-snapshot caches when toggling managed desktop", async () => {
    let enabled = false;
    mockedRpc.status.mockImplementation(async ({ botId }: { botId: string }) => ({
      botId,
      state: enabled ? "running" : "stopped",
      managedDesktop: { enabled },
    }));
    mockedRpc.setComputer.mockImplementation(async (input: { managedDesktop?: boolean }) => {
      enabled = Boolean(input.managedDesktop);
      return {};
    });

    const invalidateSpy = vi.spyOn(root.queryClient, "invalidateQueries");

    await act(async () => {
      root.render(<ManagedDesktop uid="u1" spaceId="home" botId="bot-1" name="助手一号" />);
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.textContent).toContain("开启托管云电脑");
    });

    const enableBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "开启托管云电脑",
    )!;
    await act(async () => {
      enableBtn.click();
      await flush();
    });

    await vi.waitFor(() => {
      expect(mockedRpc.setComputer).toHaveBeenCalledWith({
        botId: "bot-1",
        mode: "team",
        managedDesktop: true,
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["managed-desktop", "u1", "home"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["workbench-computer-status", "u1", "home"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["workbench-computer-status"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["thread-snapshot"],
      });
    });

    invalidateSpy.mockClear();
    const disableBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("button")).find(
      (btn) => btn.textContent?.trim() === "关闭托管云电脑",
    )!;
    await act(async () => {
      disableBtn.click();
      await flush();
    });

    await vi.waitFor(() => {
      expect(mockedRpc.setComputer).toHaveBeenLastCalledWith({
        botId: "bot-1",
        mode: "team",
        managedDesktop: false,
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["managed-desktop", "u1", "home"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["workbench-computer-status", "u1", "home"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["workbench-computer-status"],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["thread-snapshot"],
      });
    });
  });

  it("converges multiple personal bots in /w/capability/harness into 1 shared managed-desktop card anchored on the main bot", async () => {
    mockedRpc.status.mockImplementation(async ({ botId }: { botId: string }) => ({
      botId,
      state: "stopped",
      managedDesktop: { enabled: false },
    }));
    root.queryClient.setQueryData(["torchling", "directory", "u1"], {
      uid: "u1",
      bots: [
        { id: "bot-main", isMain: true },
        { id: "bot-sub-1", isMain: false },
        { id: "bot-sub-2", isMain: false },
      ],
    });

    const bots = [
      makeHarnessBot({ botId: "bot-sub-1", name: "文档专员" }),
      makeHarnessBot({ botId: "bot-main", name: "总管助手" }),
      makeHarnessBot({ botId: "bot-sub-2", name: "数据分析助手" }),
    ];

    await act(async () => {
      root.render(<ManagedDesktops uid="u1" bots={bots} />);
      await flush();
    });

    await vi.waitFor(() => {
      expect(host.querySelectorAll('section[aria-label="托管云电脑"]')).toHaveLength(1);
    });

    const card = host.querySelector<HTMLElement>('section[aria-label="托管云电脑"]')!;
    expect(card.textContent).toContain("我的个人托管云电脑（私人空间全助手共享）");
    expect(card.textContent).toContain("私人空间 3 个个人助手共享");
    expect(card.querySelector('[data-testid="managed-desktop-main-badge"]')?.textContent).toBe(
      "主 Bot",
    );
    expect(mockedRpc.status).toHaveBeenCalledWith({ botId: "bot-main" }, expect.anything());
    expect(mockedRpc.status).not.toHaveBeenCalledWith({ botId: "bot-sub-1" }, expect.anything());
  });
});
