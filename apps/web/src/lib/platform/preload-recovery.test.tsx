// @vitest-environment jsdom

import type { ReactNode } from "react";
import { act, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));

import { ErrorBoundary } from "../../components/ErrorBoundary";
import {
  connectPreloadSnapshot,
  installPreloadGuard,
  recoverChunkError,
  recoveringByReload,
  recoveryReload,
} from "./preload-guard";
import { importChunk, lazyComponent } from "./preload-recovery";

const key = "rk:preload-recovery";
const state = "rk:preload-recovery-state";
const failure = new TypeError("Failed to fetch dynamically imported module: /entry.js");
const card = () => document.querySelector("[data-preload-recovery]");
let uninstall: () => void;
function setup(online = true, storage: Partial<Storage> = sessionStorage) {
  const reload = vi.fn();
  const target = Object.assign(new EventTarget(), {
    document,
    navigator: { onLine: online },
    location: { reload },
    sessionStorage: storage,
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
  }) as unknown as Window;
  uninstall = installPreloadGuard(target);
  const emit = () => target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  return { target, reload, emit };
}
afterEach(() => {
  uninstall?.();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("preload recovery", () => {
  it("shares one guard across Vite, uncaught errors and imports and falls back if navigation stalls", async () => {
    vi.useFakeTimers();
    const { target, emit, reload } = setup();
    installPreloadGuard(target);
    emit();
    emit();
    target.dispatchEvent(new ErrorEvent("error", { error: failure }));
    await expect(importChunk(() => Promise.reject(failure))).rejects.toBe(failure);
    expect(reload).toHaveBeenCalledOnce();
    expect(recoveringByReload()).toBe(true);
    expect(Number(sessionStorage.getItem(key))).toBe(Date.now());
    await vi.advanceTimersByTimeAsync(2600);
    expect(card()?.textContent).toContain("系统已更新，请点击刷新");
    expect(recoveringByReload()).toBe(false);
  });
  it("requires strictly more than 30 seconds and never clears the timestamp on startup", () => {
    vi.useFakeTimers();
    const first = setup();
    first.emit();
    uninstall();
    vi.advanceTimersByTime(30000);
    const second = setup();
    second.emit();
    expect(second.reload).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
    uninstall();
    vi.advanceTimersByTime(1);
    const third = setup();
    third.emit();
    expect(third.reload).toHaveBeenCalledOnce();
  });
  it("uses a manual retry once offline, stamping the next page against loops", () => {
    const { reload, emit } = setup(false);
    emit();
    emit();
    expect(reload).not.toHaveBeenCalled();
    const button = card()?.querySelector("button");
    button?.click();
    button?.click();
    expect(reload).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(key)).toBeTruthy();
  });
  it.each(["access", "read", "write", "lost"] as const)("survives storage %s failure", (mode) => {
    const denied = () => {
      throw Error("unavailable");
    };
    const { target, reload, emit } = setup(true, {
      getItem: mode === "read" ? denied : () => null,
      setItem: mode === "write" ? denied : vi.fn(),
    });
    if (mode === "access") Object.defineProperty(target, "sessionStorage", { get: denied });
    expect(connectPreloadSnapshot(() => ({}))).toEqual({});
    emit();
    expect(reload).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
  });
  it("restores only read-only peer fields and consumes them once", () => {
    setup();
    const peerConversation = { peerBotId: "one", peerBotName: "Helper" };
    connectPreloadSnapshot(() => ({
      peerConversation: { ...peerConversation, draft: "private" },
      form: "private",
    }));
    expect(recoveryReload()).toBe(true);
    expect(sessionStorage.getItem(state)).not.toContain("private");
    expect(connectPreloadSnapshot(() => ({}))).toEqual({ peerConversation });
    expect(connectPreloadSnapshot(() => ({}))).toEqual({});
  });
  it("discards corrupt snapshots without interfering with startup", () => {
    setup();
    sessionStorage.setItem(state, "invalid");
    expect(connectPreloadSnapshot(() => ({}))).toEqual({});
    expect(sessionStorage.getItem(state)).toBeNull();
  });
  it("retains unsaved form values in place without persisting them", () => {
    const field = document.body.appendChild(document.createElement("textarea"));
    field.value = "unsent";
    try {
      const { reload, emit } = setup();
      emit();
      expect(reload).not.toHaveBeenCalled();
      expect(field.value).toBe("unsent");
      expect(sessionStorage.length).toBe(0);
      expect(card()).not.toBeNull();
    } finally {
      field.remove();
    }
  });
  it("leaves application failures alone", async () => {
    const { reload } = setup();
    expect(recoverChunkError(new Error("Save failed"))).toBe(false);
    await expect(
      importChunk(async () => {
        throw Error("Business failure");
      }),
    ).rejects.toThrow("Business failure");
    await expect(importChunk(async () => 42)).resolves.toBe(42);
    expect(reload).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });
  async function renderLazy(failChunk: () => Promise<() => ReactNode>) {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const Section = lazyComponent(failChunk);
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ErrorBoundary fallback="failed">
          <Suspense fallback="loading">
            <Section />
          </Suspense>
        </ErrorBoundary>,
      );
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    const text = container.textContent;
    act(() => root.unmount());
    return text;
  }

  it("settles a failed lazy import and leaves a visible recovery action above the boundary", async () => {
    const { reload } = setup(false);
    expect(
      await renderLazy(async () => {
        throw failure;
      }),
    ).toBe("failed");
    expect(reload).not.toHaveBeenCalled();
    expect(card()?.querySelector("button")?.textContent).toBe("刷新");
  });
});
