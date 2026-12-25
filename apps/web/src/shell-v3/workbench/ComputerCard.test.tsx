// @vitest-environment jsdom
import type { ComputerStatus } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient } from "@tanstack/react-query";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { WorkbenchComputerRpc } from "./ComputerCard";
import { WorkbenchComputerCard } from "./ComputerCard";

function makeStatus(overrides: Partial<ComputerStatus> = {}): ComputerStatus {
  return {
    botId: "bot-1",
    mode: "dedicated",
    kind: "docker",
    state: "running",
    controlHolder: "none",
    controlBotId: null,
    takeoverRequested: false,
    screenAvailable: true,
    screenWidth: 1280,
    screenHeight: 800,
    homeRevision: null,
    busyBotName: null,
    canUpdate: false,
    terminalAvailable: true,
    ...overrides,
  };
}

const VALID_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("WorkbenchComputerCard", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function createRpc(
    statusImpl: () => Promise<ComputerStatus>,
    overrides: Partial<WorkbenchComputerRpc> = {},
  ) {
    return {
      status: vi.fn(statusImpl),
      preview: vi.fn(async () => ({ image: VALID_PNG })),
      boot: vi.fn(async () => makeStatus({ state: "running" })),
      stop: vi.fn(async () => makeStatus({ state: "stopped" })),
      screenUrl: vi.fn(async () => ({ url: "/novnc/session/view/ticket-1/vnc.html" })),
      ...overrides,
    };
  }

  it("shows running badge, thumbnail preview, one-click open, and passes preview: true on DesktopScreen", async () => {
    const rpc = createRpc(async () =>
      makeStatus({ state: "running", managedDesktop: { enabled: true } }),
    );
    await act(async () => {
      root.render(<WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active rpc={rpc} />);
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "运行中",
      );
      expect(host.querySelector("img")?.getAttribute("src")).toBe(VALID_PNG);
    });
    expect(rpc.preview).toHaveBeenCalledWith({ botId: "bot-1" }, expect.anything());

    // Clicking the running thumbnail opens DesktopScreen with preview: true (keeps auto-sleep intact).
    const thumb = host.querySelector<HTMLButtonElement>(
      '[data-testid="workbench-computer-thumbnail"]',
    )!;
    expect(thumb.tagName).toBe("BUTTON");
    await act(async () => {
      thumb.click();
      await flush();
    });
    expect(rpc.screenUrl).toHaveBeenCalledWith(
      { botId: "bot-1", viewOnly: true, preview: true },
      expect.anything(),
    );

    // Stop button calls rpc.computer.stop.
    const stopBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="workbench-computer-stop"]',
    )!;
    await act(async () => {
      stopBtn.click();
      await flush();
    });
    expect(rpc.stop).toHaveBeenCalledWith({ botId: "bot-1" });
  });

  it("calls onOpenComputer directly for non-managed running cloud computer", async () => {
    const onOpenComputer = vi.fn();
    const rpc = createRpc(async () => makeStatus({ state: "running" }));
    await act(async () => {
      root.render(
        <WorkbenchComputerCard
          uid="u1"
          botId="bot-1"
          spaceId="home"
          active
          rpc={rpc}
          onOpenComputer={onOpenComputer}
        />,
      );
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-open"]')).toBeTruthy();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="workbench-computer-open"]')!.click();
    });
    expect(onOpenComputer).toHaveBeenCalledWith("bot-1");
  });

  it.each(["stopped", "suspended"] as const)(
    "never auto-boots when clicking thumbnail in %s state and wakes only via explicit button",
    async (sleepState) => {
      const onOpenComputer = vi.fn();
      const rpc = createRpc(async () => makeStatus({ state: sleepState }));
      await act(async () => {
        root.render(
          <WorkbenchComputerCard
            uid="u1"
            botId="bot-1"
            spaceId="home"
            active
            rpc={rpc}
            onOpenComputer={onOpenComputer}
          />,
        );
        await flush();
      });
      await vi.waitFor(() => {
        expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
          "休眠中",
        );
      });
      // Must NOT fetch preview while sleeping.
      expect(rpc.preview).not.toHaveBeenCalled();

      // Thumbnail MUST NOT be a button and clicking it MUST NOT boot.
      const thumb = host.querySelector<HTMLElement>(
        '[data-testid="workbench-computer-thumbnail"]',
      )!;
      expect(thumb.tagName).toBe("DIV");
      await act(async () => {
        thumb.click();
        await flush();
      });
      expect(rpc.boot).not.toHaveBeenCalled();
      expect(onOpenComputer).not.toHaveBeenCalled();

      // Only clicking the explicit wake button triggers boot.
      const wakeBtn = host.querySelector<HTMLButtonElement>(
        '[data-testid="workbench-computer-wake"]',
      )!;
      expect(wakeBtn.textContent).toContain("唤醒并打开");
      await act(async () => {
        wakeBtn.click();
        await flush();
      });
      expect(rpc.boot).toHaveBeenCalledExactlyOnceWith({ botId: "bot-1" });
      expect(onOpenComputer).toHaveBeenCalledWith("bot-1");
    },
  );

  it("shows local device status without cloud boot button when runsOnUserMachine is true", async () => {
    const rpc = createRpc(async () =>
      makeStatus({ kind: "desktop", runsOnUserMachine: true, state: "stopped" }),
    );
    await act(async () => {
      root.render(<WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active rpc={rpc} />);
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-local-info"]')).toBeTruthy();
    });
    expect(
      host
        .querySelector('[data-testid="workbench-computer-card"]')
        ?.getAttribute("data-computer-mode"),
    ).toBe("user-machine");
    expect(host.querySelector('[data-testid="workbench-computer-wake"]')).toBeNull();
    expect(host.querySelector('[data-testid="workbench-computer-open"]')).toBeNull();
    expect(rpc.preview).not.toHaveBeenCalled();
    expect(rpc.boot).not.toHaveBeenCalled();
  });

  it("shows 已停用 state when managedDesktop is disabled and blocks booting", async () => {
    const rpc = createRpc(async () =>
      makeStatus({ state: "stopped", managedDesktop: { enabled: false } }),
    );
    await act(async () => {
      root.render(<WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active rpc={rpc} />);
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "已停用",
      );
    });
    expect(host.querySelector('[data-testid="workbench-computer-wake"]')).toBeNull();
    // Without canManage (non-owner / unauthorized), enable & harness shortcuts stay strictly hidden.
    expect(host.querySelector('[data-testid="workbench-computer-enable"]')).toBeNull();
    expect(host.querySelector('[data-testid="workbench-computer-harness-link"]')).toBeNull();
    expect(rpc.preview).not.toHaveBeenCalled();
  });

  it("shows explicit quick-enable and harness link in 已停用 state only when canManage is true", async () => {
    let enabled = false;
    const setComputer = vi.fn(async () => {
      enabled = true;
      return { ok: true };
    });
    const rpc = createRpc(
      async () =>
        makeStatus({
          state: enabled ? "stopped" : "stopped",
          managedDesktop: { enabled },
        }),
      { setComputer },
    );
    await act(async () => {
      root.render(
        <WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active canManage rpc={rpc} />,
      );
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-enable"]')).toBeTruthy();
    });
    expect(
      host.querySelector('[data-testid="workbench-computer-disabled"]')?.textContent,
    ).toContain("私人空间");
    const invalidateSpy = vi.spyOn(root.queryClient, "invalidateQueries");
    const harnessLink = host.querySelector<HTMLAnchorElement>(
      '[data-testid="workbench-computer-harness-link"]',
    )!;
    expect(harnessLink.getAttribute("href")).toBe("/w/capability/harness");
    expect(harnessLink.textContent).toContain("去开启 / 绑定本机电脑");

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="workbench-computer-enable"]')!.click();
      await flush();
    });
    expect(setComputer).toHaveBeenCalledExactlyOnceWith({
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
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "休眠中",
      );
    });
  });

  it("strictly hides the card in supervision mode or when computer status permission is denied", async () => {
    const rpc = createRpc(async () => makeStatus({ state: "running" }));
    await act(async () => {
      root.render(
        <WorkbenchComputerCard
          uid="u1"
          botId="bot-1"
          spaceId="home"
          active
          supervision
          rpc={rpc}
        />,
      );
      await flush();
    });
    expect(host.querySelector('[data-testid="workbench-computer-card"]')).toBeNull();
    expect(rpc.status).not.toHaveBeenCalled();
    expect(rpc.preview).not.toHaveBeenCalled();

    const deniedRpc = createRpc(async () => {
      throw new Error("FORBIDDEN");
    });
    await act(async () => {
      root.render(
        <WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active rpc={deniedRpc} />,
      );
      await flush();
    });
    await vi.waitFor(() => {
      expect(deniedRpc.status).toHaveBeenCalled();
    });
    expect(host.querySelector('[data-testid="workbench-computer-card"]')).toBeNull();
  });

  it("pauses preview polling when tab is inactive or document is hidden and blocks unsafe image URLs", async () => {
    const rpc = createRpc(async () => makeStatus({ state: "running" }), {
      preview: vi.fn(async () => ({ image: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" })),
    });
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    await act(async () => {
      root.render(<WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active rpc={rpc} />);
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "运行中",
      );
    });
    // Hidden tab must pause preview fetching.
    expect(rpc.preview).not.toHaveBeenCalled();

    // Leaving tab (active=false) while visible also keeps preview paused.
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      root.render(
        <WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active={false} rpc={rpc} />,
      );
      await flush();
    });
    expect(rpc.preview).not.toHaveBeenCalled();

    // Returning to active tab fetches preview, but unsafe SVG data URL is rejected (0 XSS).
    await act(async () => {
      root.render(<WorkbenchComputerCard uid="u1" botId="bot-1" spaceId="home" active rpc={rpc} />);
      await flush();
    });
    await vi.waitFor(() => {
      expect(rpc.preview).toHaveBeenCalledOnce();
    });
    expect(host.querySelector("img")).toBeNull();
  });

  it("refetches live computer status immediately on mount even when stale initialComputer is provided under non-zero staleTime", async () => {
    await act(async () => root.unmount());
    root.queryClient.clear();
    const staleQueryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: 60_000 } },
    });
    root = createQueryRoot(host, staleQueryClient);

    const staleSeeded = makeStatus({
      state: "stopped",
      managedDesktop: { enabled: false },
    });
    const rpc = createRpc(async () =>
      makeStatus({
        state: "running",
        managedDesktop: { enabled: true },
      }),
    );

    await act(async () => {
      root.render(
        <WorkbenchComputerCard
          uid="u1"
          botId="bot-1"
          spaceId="home"
          active
          initialComputer={staleSeeded}
          rpc={rpc}
        />,
      );
      await flush();
    });

    await vi.waitFor(() => {
      expect(rpc.status).toHaveBeenCalledWith({ botId: "bot-1" }, expect.anything());
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "运行中",
      );
    });
  });

  it("W3B2-JIA-01: syncs ComputerCard immediately from stopped to running when live initialComputer or ManagedDesktop cache updates", async () => {
    let liveState: ComputerStatus["state"] = "stopped";
    const rpc = createRpc(async () =>
      makeStatus({ state: liveState, managedDesktop: { enabled: true } }),
    );
    const stoppedStatus = makeStatus({ state: "stopped", managedDesktop: { enabled: true } });
    const runningStatus = makeStatus({ state: "running", managedDesktop: { enabled: true } });

    await act(async () => {
      root.render(
        <WorkbenchComputerCard
          uid="u1"
          botId="bot-1"
          spaceId="home"
          active
          initialComputer={stoppedStatus}
          rpc={rpc}
        />,
      );
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "休眠中",
      );
    });

    // Live SSE / thread snapshot transitions state from stopped -> running.
    liveState = "running";
    await act(async () => {
      root.render(
        <WorkbenchComputerCard
          uid="u1"
          botId="bot-1"
          spaceId="home"
          active
          initialComputer={runningStatus}
          rpc={rpc}
        />,
      );
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="workbench-computer-status"]')?.textContent).toBe(
        "运行中",
      );
    });
    expect(
      root.queryClient.getQueryData<ComputerStatus>(["managed-desktop", "u1", "home", "bot-1"])
        ?.state,
    ).toBe("running");
  });

  it("W3B2-BING-04: pauses thumbnail preview while DesktopScreen modal is open and keeps noVNC iframe mounted across re-renders", async () => {
    const screenUrlSpy = vi.fn(
      async (
        _input: { botId: string; viewOnly?: boolean; preview?: boolean },
        _options?: { signal?: AbortSignal },
      ) => ({ url: "/novnc/session/view/ticket-1/vnc.html" }),
    );
    const baseRpc = createRpc(
      async () => makeStatus({ state: "running", managedDesktop: { enabled: true } }),
      { screenUrl: screenUrlSpy },
    );

    const renderWithFreshRpcProxy = (version: number) =>
      root.render(
        <WorkbenchComputerCard
          uid="u1"
          botId="bot-1"
          spaceId="home"
          active
          rpc={{
            ...baseRpc,
            // Simulate @orpc/client Proxy returning a fresh function identity every render.
            screenUrl: (input, options) => {
              void version;
              return screenUrlSpy(input, options);
            },
          }}
        />,
      );

    await act(async () => {
      renderWithFreshRpcProxy(1);
      await flush();
    });
    await vi.waitFor(() => {
      expect(host.querySelector("img")).toBeTruthy();
    });

    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="workbench-computer-thumbnail"]')!
        .click();
      await flush();
    });
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="managed-desktop-iframe"]')).toBeTruthy();
    });
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector('[data-testid="workbench-computer-open-placeholder"]')).toBeTruthy();
    expect(screenUrlSpy).toHaveBeenCalledTimes(1);

    // Re-render parent with fresh RPC function identities: modal iframe MUST stay connected and never reset.
    await act(async () => {
      renderWithFreshRpcProxy(2);
      await flush();
    });
    expect(screenUrlSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-testid="managed-desktop-iframe"]')).toBeTruthy();
    expect(document.body.textContent).not.toContain("正在连接桌面…");
  });
});
