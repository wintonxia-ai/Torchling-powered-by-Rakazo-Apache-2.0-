// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { retryDirectory, verificationTimeout, WaitingForTarget } from "./access-retry";
import { bindNavigationSession, navigationAccess } from "./navigation-cache";

it("retries only a timed-out directory read once, within the same login", () => {
  bindNavigationSession("owner", "org");
  const epoch = navigationAccess().sessionEpoch;
  const timeout = new DOMException("timeout", "TimeoutError");
  expect(retryDirectory("owner", epoch, 0, timeout)).toBe(true);
  expect(retryDirectory("owner", epoch, 1, timeout)).toBe(false);
  expect(retryDirectory("owner", epoch, 0, new DOMException("cancel", "AbortError"))).toBe(false);
  expect(retryDirectory("owner", epoch, 0, Error("forbidden"))).toBe(false);
  bindNavigationSession("other", "org");
  expect(retryDirectory("owner", epoch, 0, timeout)).toBe(false);
  bindNavigationSession(null, null);
});
it("never retries chat implicitly and restarts verification on an explicit click", () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host),
    refresh = vi.fn();
  try {
    act(() => root.render(<WaitingForTarget refresh={refresh} />));
    expect(host.textContent).toContain("正在核对");
    act(() => {
      vi.advanceTimersByTime(verificationTimeout);
    });
    expect(host.textContent).toContain("超时");
    expect(refresh).not.toHaveBeenCalled();
    act(() => host.querySelector("button")!.click());
    expect(refresh).toHaveBeenCalledOnce();
    expect(host.querySelector("button")).toBeNull();
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
