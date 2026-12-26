// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ComputerStatus, MessageBlock } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { InlineComputerRpc } from "../messages/InlineComputerCard";
import {
  extractComputerToolSummary,
  hasComputerToolCall,
  InlineComputerCard,
} from "../messages/InlineComputerCard";
import {
  createLocalBrowserPairCode,
  formatPairCode,
  formatRemainingDuration,
  getLocalBrowserStatus,
  LOCAL_BROWSER_PAIR_PATH,
  LOCAL_BROWSER_REVOKE_PATH,
  LOCAL_BROWSER_STATUS_PATH,
  LocalBrowserClientError,
  revokeLocalBrowserSession,
} from "./client";
import { LocalBrowserPairModal } from "./LocalBrowserPairModal";
import { LocalBrowserSettingsCard } from "./LocalBrowserSettingsCard";
import { LocalBrowserTopBarControl } from "./LocalBrowserTopBarControl";

function jsonResponse(payload: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function htmlResponse(html: string, status = 502): Response {
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

function makeCloudStatus(overrides: Partial<ComputerStatus> = {}): ComputerStatus {
  return {
    botId: "bot-1",
    mode: "team",
    kind: "docker",
    state: "running",
    controlHolder: "none",
    controlBotId: null,
    takeoverRequested: false,
    screenAvailable: false,
    screenWidth: 1280,
    screenHeight: 800,
    homeRevision: null,
    busyBotName: null,
    canUpdate: false,
    terminalAvailable: true,
    managedDesktop: { enabled: true },
    ...overrides,
  };
}

describe("LocalBrowser Phase 1 Web E3", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createQueryRoot>;
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    host = document.body.appendChild(document.createElement("div"));
    root = createQueryRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    root.queryClient.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe("client HTTP contract and graceful degradation", () => {
    it("formats pair codes and remaining durations cleanly", () => {
      expect(formatPairCode("482913")).toBe("482 913");
      expect(formatPairCode("1234")).toBe("1234");
      expect(formatRemainingDuration(0)).toBe("已过期");
      expect(formatRemainingDuration(-500)).toBe("已过期");
      expect(formatRemainingDuration(45_000)).toBe("剩余 45 秒");
      expect(formatRemainingDuration(25 * 60_000)).toBe("剩余 25 分钟");
      expect(formatRemainingDuration(102 * 60_000)).toBe("剩余 1 小时 42 分钟");
    });

    it("supports both { pairCode, ttlSeconds } and { code, expiresInSec } response formats", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          {
            pairCode: "482913",
            expiresAt: "2026-12-26T07:00:00.000Z",
            ttlSeconds: 60,
          },
          201,
        ),
      );
      const first = await createLocalBrowserPairCode({ spaceId: "space-personal" });
      expect(first).toEqual({
        pairCode: "482913",
        expiresAt: "2026-12-26T07:00:00.000Z",
        ttlSeconds: 60,
        wsPath: undefined,
      });
      expect(fetchMock).toHaveBeenCalledWith(
        LOCAL_BROWSER_PAIR_PATH,
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ spaceId: "space-personal" }),
        }),
      );

      fetchMock.mockResolvedValueOnce(
        jsonResponse(
          {
            code: "915204",
            expiresAt: "2026-12-26T07:01:00.000Z",
            expiresInSec: 60,
            wsPath: "/api/v1/torchling/local-browser/ws",
          },
          201,
        ),
      );
      const second = await createLocalBrowserPairCode({ spaceId: "space-personal" });
      expect(second).toEqual({
        pairCode: "915204",
        expiresAt: "2026-12-26T07:01:00.000Z",
        ttlSeconds: 60,
        wsPath: "/api/v1/torchling/local-browser/ws",
      });
    });

    it("silently degrades GET /status on 404, 503, non-JSON HTML, and network failures with 0 console errors", async () => {
      fetchMock.mockResolvedValueOnce(htmlResponse("<html>404 Not Found</html>", 404));
      const r404 = await getLocalBrowserStatus({ spaceId: "space-personal" });
      expect(r404).toEqual({
        available: false,
        connected: false,
        activeOrigin: null,
        allowedOrigins: [],
        pendingWriteConfirm: false,
      });

      fetchMock.mockResolvedValueOnce(htmlResponse("<html>503 Service Unavailable</html>", 503));
      const r503 = await getLocalBrowserStatus({ spaceId: "space-personal" });
      expect(r503.available).toBe(false);
      expect(r503.connected).toBe(false);

      fetchMock.mockResolvedValueOnce(htmlResponse("<!doctype html><body>Bad Gateway</body>", 200));
      const rHtml = await getLocalBrowserStatus({ spaceId: "space-personal" });
      expect(rHtml.available).toBe(false);
      expect(rHtml.connected).toBe(false);

      fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
      const rNet = await getLocalBrowserStatus({ spaceId: "space-personal" });
      expect(rNet.available).toBe(false);
      expect(rNet.connected).toBe(false);

      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it("maps 403, 404, 429, and non-JSON HTML errors on POST /pair and /revoke to friendly Chinese messages", async () => {
      fetchMock.mockResolvedValueOnce(
        jsonResponse({ code: "E_SPACE_FORBIDDEN", message: "raw english stack" }, 403),
      );
      await expect(createLocalBrowserPairCode({ spaceId: "space-shared" })).rejects.toMatchObject({
        name: "LocalBrowserClientError",
        message: "本机 Chrome 协同仅限个人私有空间使用",
      });

      fetchMock.mockResolvedValueOnce(htmlResponse("<html>404 nginx</html>", 404));
      try {
        await createLocalBrowserPairCode({ spaceId: "space-personal" });
        expect.unreachable("expected 404 error");
      } catch (error) {
        expect(error).toBeInstanceOf(LocalBrowserClientError);
        expect((error as Error).message).toContain("尚未启用");
        expect((error as Error).message).not.toContain("<html>");
        expect((error as Error).message).not.toContain("nginx");
      }

      fetchMock.mockResolvedValueOnce(
        jsonResponse({ code: "E_PAIR_RATE_LIMITED" }, 429, { "Retry-After": "45" }),
      );
      await expect(createLocalBrowserPairCode({ spaceId: "space-personal" })).rejects.toMatchObject(
        {
          message: "操作过于频繁，请 1 分钟后再试（45 秒后重试）",
        },
      );

      fetchMock.mockResolvedValueOnce(
        jsonResponse({ revoked: true, revokedSessionId: "lbs_1" }, 200),
      );
      const revoked = await revokeLocalBrowserSession({
        spaceId: "space-personal",
        sessionId: "lbs_1",
        reason: "emergency_stop",
      });
      expect(revoked).toEqual({ revoked: true, revokedSessionId: "lbs_1" });
      expect(fetchMock).toHaveBeenLastCalledWith(
        LOCAL_BROWSER_REVOKE_PATH,
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ sessionId: "lbs_1", reason: "emergency_stop" }),
        }),
      );
    });
  });

  describe("LocalBrowserPairModal", () => {
    it("generates a 6-digit pair code, copies raw digits, ticks 60s countdown, expires, and refreshes", async () => {
      vi.useFakeTimers();
      const baseTime = new Date("2026-12-26T06:00:00.000Z").getTime();
      vi.setSystemTime(baseTime);

      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });

      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(
            {
              pairCode: "482913",
              expiresAt: new Date(baseTime + 60_000).toISOString(),
              ttlSeconds: 60,
            },
            201,
          ),
        )
        .mockResolvedValueOnce(
          jsonResponse(
            {
              pairCode: "739105",
              expiresAt: new Date(baseTime + 125_000).toISOString(),
              ttlSeconds: 60,
            },
            201,
          ),
        );

      async function settleFakeTimers() {
        await act(async () => {
          for (let i = 0; i < 10; i += 1) {
            await Promise.resolve();
          }
          await vi.advanceTimersByTimeAsync(0);
          for (let i = 0; i < 10; i += 1) {
            await Promise.resolve();
          }
        });
      }

      await act(async () => {
        root.render(
          <LocalBrowserPairModal open uid="u1" spaceId="space-personal" onClose={() => {}} />,
        );
      });
      await settleFakeTimers();

      const codeEl = document.querySelector('[data-testid="local-browser-pair-code"]');
      expect(codeEl?.textContent).toBe("482 913");
      expect(
        document.querySelector('[data-testid="local-browser-pair-countdown"]')?.textContent,
      ).toBe("剩余 60 秒");
      expect(
        document.querySelector('[data-testid="local-browser-security-boundaries"]')?.textContent,
      ).toContain("Alt+Shift+X");
      expect(document.body.textContent).not.toContain("extensions/torchling-chrome/dist/unpacked/");
      expect(
        document.querySelector('[data-testid="local-browser-plugin-download"]')?.textContent,
      ).toContain("下载 Chrome 插件包");

      // Copy button copies raw 6-digit code
      const copyBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-pair-copy"]',
      )!;
      await act(async () => {
        copyBtn.click();
      });
      await settleFakeTimers();
      expect(writeText).toHaveBeenCalledWith("482913");
      expect(copyBtn.textContent).toContain("已复制");

      // Advance 30 seconds -> countdown updates to 30s
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(
        document.querySelector('[data-testid="local-browser-pair-countdown"]')?.textContent,
      ).toBe("剩余 30 秒");

      // Advance remaining 35 seconds -> expired state
      await act(async () => {
        await vi.advanceTimersByTimeAsync(35_000);
      });
      expect(
        document.querySelector('[data-testid="local-browser-pair-countdown"]')?.textContent,
      ).toBe("已过期");
      expect(copyBtn.disabled).toBe(true);

      // Refresh pair code
      const refreshBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-pair-refresh"]',
      )!;
      expect(refreshBtn.textContent).toContain("重新生成配对码");
      await act(async () => {
        refreshBtn.click();
      });
      await settleFakeTimers();
      expect(document.querySelector('[data-testid="local-browser-pair-code"]')?.textContent).toBe(
        "739 105",
      );
      expect(
        document.querySelector('[data-testid="local-browser-pair-countdown"]')?.textContent,
      ).toBe("剩余 60 秒");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("uses human install copy and falls back when the plugin pack is not hosted", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(
            {
              pairCode: "482913",
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              ttlSeconds: 60,
            },
            201,
          ),
        )
        .mockResolvedValueOnce(new Response(null, { status: 404 }));

      await act(async () => {
        root.render(
          <LocalBrowserPairModal open uid="u1" spaceId="space-personal" onClose={() => {}} />,
        );
      });
      await act(async () => {
        await flush();
      });

      const source = readFileSync(
        path.resolve(import.meta.dirname, "LocalBrowserPairModal.tsx"),
        "utf8",
      );
      expect(source).not.toContain("extensions/torchling-chrome/dist/unpacked/");
      expect(document.body.textContent).not.toContain("extensions/torchling-chrome/dist/unpacked/");

      const download = document.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-plugin-download"]',
      )!;
      await act(async () => {
        download.click();
        await flush();
      });
      expect(writeText).toHaveBeenCalled();
      expect(
        document.querySelector('[data-testid="local-browser-plugin-hint"]')?.textContent,
      ).toMatch(/安装说明已复制|管理员/);
    });

    it("does not download when HEAD falls back to the SPA index.html", async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      const click = vi.fn();
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText },
      });
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(click);
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(
            {
              pairCode: "482913",
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              ttlSeconds: 60,
            },
            201,
          ),
        )
        .mockResolvedValueOnce(
          new Response("<!doctype html><title>Torchling</title>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
        );

      await act(async () => {
        root.render(
          <LocalBrowserPairModal open uid="u1" spaceId="space-personal" onClose={() => {}} />,
        );
      });
      await act(async () => {
        await flush();
      });

      const download = document.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-plugin-download"]',
      )!;
      await act(async () => {
        download.click();
        await flush();
      });

      expect(fetchMock).toHaveBeenCalledWith("/downloads/torchling-chrome.zip", {
        method: "HEAD",
        headers: { Accept: "application/zip, application/octet-stream" },
      });
      expect(click).not.toHaveBeenCalled();
      expect(writeText).toHaveBeenCalled();
      expect(
        document.querySelector('[data-testid="local-browser-plugin-hint"]')?.textContent,
      ).toMatch(/安装说明已复制|管理员/);
    });
  });

  describe("LocalBrowserTopBarControl and RT-15 space isolation", () => {
    it("renders nothing and makes 0 fetch calls in non-personal spaces (public Bot, shared, project, group)", async () => {
      await act(async () => {
        root.render(
          <>
            <LocalBrowserTopBarControl uid="u1" spaceId="space-shared" isPersonalSpace={false} />
            <LocalBrowserTopBarControl
              uid="u1"
              spaceId="space-personal"
              isPersonalSpace
              enabled={false}
            />
            <LocalBrowserTopBarControl uid="" spaceId="space-personal" isPersonalSpace />
            <LocalBrowserTopBarControl uid="u1" spaceId="" isPersonalSpace />
            <LocalBrowserSettingsCard uid="u1" spaceId="space-shared" enabled={false} />
          </>,
        );
        await flush();
      });

      expect(host.innerHTML).toBe("");
      expect(fetchMock).not.toHaveBeenCalled();

      // Verify chat-area.tsx enforces personal zero-peer non-group guard on LocalBrowserTopBarControl
      const chatAreaSource = readFileSync(
        path.resolve(import.meta.dirname, "../../shell-v3/workbench/chat-area.tsx"),
        "utf8",
      );
      expect(chatAreaSource).toContain("LocalBrowserTopBarControl");
      expect(chatAreaSource).toContain("isPersonalSpace={!isSharedOrPublicBot && !hasSpacePeers}");
      expect(chatAreaSource).toContain('"peers" in space');
      expect(chatAreaSource).toContain("!inGroup");
      expect(chatAreaSource).toContain("!groupId");
      expect(chatAreaSource).toContain("space.personalMainBotId");
    });

    it("gracefully degrades on 404/503 without polling storm or console errors and opens modal on click", async () => {
      fetchMock
        .mockResolvedValueOnce(htmlResponse("<html>Not Found</html>", 404))
        .mockResolvedValueOnce(htmlResponse("<html>Service Unavailable</html>", 503));

      await act(async () => {
        root.render(
          <LocalBrowserTopBarControl uid="u1" spaceId="space-personal" isPersonalSpace />,
        );
      });
      await act(async () => {
        await vi.waitFor(() => {
          expect(
            host
              .querySelector<HTMLButtonElement>('[data-testid="local-browser-connect-btn"]')
              ?.getAttribute("data-local-browser-state"),
          ).toBe("unavailable");
        });
      });

      const connectBtn = host.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-connect-btn"]',
      )!;
      expect(connectBtn).toBeTruthy();
      expect(connectBtn.getAttribute("data-local-browser-state")).toBe("unavailable");
      expect(connectBtn.textContent).toContain("本机 Chrome");
      expect(connectBtn.getAttribute("aria-label")).toBe("连接本机 Chrome");
      expect(connectBtn.getAttribute("title")).toBe("连接本机 Chrome");
      expect(connectBtn.className).toContain("whitespace-nowrap");
      expect(connectBtn.className).toContain("shrink-0");
      expect(connectBtn.className).toContain("px-2");
      expect(connectBtn.className).toContain("gap-1");
      expect(connectBtn.className).toContain("text-label");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(LOCAL_BROWSER_STATUS_PATH, expect.anything());
      expect(consoleErrorSpy).not.toHaveBeenCalled();

      // Opening modal when E2 is unavailable displays friendly Chinese error
      await act(async () => {
        connectBtn.click();
      });
      await act(async () => {
        await vi.waitFor(() => {
          expect(document.querySelector('[data-testid="local-browser-pair-modal"]')).toBeTruthy();
          expect(document.body.textContent).toContain("本机 Chrome 扩展中继服务尚未启用");
        });
      });
      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it("renders connected status badge, Popover origins, and executes red emergency stop via POST /revoke", async () => {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            connected: true,
            sessionId: "lbs_active_1",
            extensionVersion: "0.1.0",
            activeOrigin: "https://oa.example.com",
            allowedOrigins: ["https://oa.example.com", "https://docs.example.com"],
            pendingWriteConfirm: false,
            expiresAt: "2026-12-26T08:00:00.000Z",
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ revoked: true, revokedSessionId: "lbs_active_1" }, 200),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            connected: false,
            activeOrigin: null,
            allowedOrigins: [],
            pendingWriteConfirm: false,
          }),
        );

      await act(async () => {
        root.render(
          <LocalBrowserTopBarControl uid="u1" spaceId="space-personal" isPersonalSpace />,
        );
        await flush();
      });

      await vi.waitFor(() => {
        expect(
          host.querySelector<HTMLButtonElement>('[data-testid="local-browser-status-trigger"]'),
        ).toBeTruthy();
      });

      const statusTrigger = host.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-status-trigger"]',
      )!;
      expect(statusTrigger.textContent).toContain("本机 Chrome");
      expect(statusTrigger.getAttribute("aria-label")).toBe(
        "本机 Chrome 已连接，点击查看授权与急停",
      );
      expect(statusTrigger.getAttribute("title")).toBe("本机 Chrome 已连接");
      expect(statusTrigger.className).toContain("whitespace-nowrap");
      expect(statusTrigger.className).toContain("shrink-0");
      expect(statusTrigger.className).toContain("px-2");
      expect(statusTrigger.className).toContain("gap-1");
      expect(statusTrigger.className).toContain("text-label");
      expect(
        statusTrigger.querySelector('[data-testid="local-browser-connected-dot"]'),
      ).toBeTruthy();

      // Open Popover
      await act(async () => {
        statusTrigger.click();
        await flush();
      });

      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="local-browser-popover"]')).toBeTruthy();
      });
      expect(
        document.querySelector('[data-testid="local-browser-active-origin"]')?.textContent,
      ).toBe("https://oa.example.com");
      expect(
        document.querySelector('[data-testid="local-browser-allowed-origins"]')?.textContent,
      ).toContain("https://docs.example.com");

      // Click red emergency stop
      const stopBtn = document.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-emergency-stop"]',
      )!;
      expect(stopBtn.textContent).toContain("立即断连并撤销授权");
      await act(async () => {
        stopBtn.click();
        await flush();
      });

      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          LOCAL_BROWSER_REVOKE_PATH,
          expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ sessionId: "lbs_active_1", reason: "emergency_stop" }),
          }),
        );
        expect(host.querySelector('[data-testid="local-browser-connect-btn"]')).toBeTruthy();
      });
    });

    it("W4A-TOPBAR-OVERFLOW: keeps top bar compact with flex-1 min-w-0 title and uncapped right actions", () => {
      const chatAreaSource = readFileSync(
        path.resolve(import.meta.dirname, "../../shell-v3/workbench/chat-area.tsx"),
        "utf8",
      );
      expect(chatAreaSource).toContain("[&_[data-testid=workbench-bot-identity]]:min-w-0");
      expect(chatAreaSource).toContain("[&_[data-testid=workbench-bot-identity]]:flex-1");
      expect(chatAreaSource).toContain("[&_[data-testid=workbench-bot-identity]+div]:max-w-none");
      expect(chatAreaSource).toContain("[&_[data-testid=workbench-bot-identity]+div]:shrink-0");
      expect(chatAreaSource).toContain("md:[&_[data-testid=chat-header]>div:first-child]:hidden");
      expect(chatAreaSource).toContain(
        "@max-2xl/workbench:[&_[data-testid=workbench-bot-identity]+div_[data-variant=floating]]:size-8",
      );
    });
  });

  describe("LocalBrowserSettingsCard", () => {
    it("displays connected session TTL, whitelist, CRX offline guide, and executes emergency stop", async () => {
      const futureIso = new Date(Date.now() + 90 * 60_000).toISOString();
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            connected: true,
            sessionId: "lbs_settings_1",
            activeOrigin: "https://erp.internal.local",
            allowedOrigins: ["https://erp.internal.local"],
            pendingWriteConfirm: false,
            expiresAt: futureIso,
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ revoked: true, revokedSessionId: "lbs_settings_1" }, 200),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            connected: false,
            activeOrigin: null,
            allowedOrigins: [],
            pendingWriteConfirm: false,
          }),
        );

      await act(async () => {
        root.render(<LocalBrowserSettingsCard uid="u1" spaceId="space-personal" />);
        await flush();
      });

      await vi.waitFor(() => {
        expect(
          host.querySelector('[data-testid="local-browser-settings-status"]')?.textContent,
        ).toBe("已连接");
      });
      expect(
        host.querySelector('[data-testid="local-browser-settings-ttl"]')?.textContent,
      ).toContain("剩余 1 小时");
      expect(
        host.querySelector('[data-testid="local-browser-settings-origins"]')?.textContent,
      ).toContain("https://erp.internal.local");
      expect(host.querySelector('[data-testid="local-browser-crx-guide"]')?.textContent).toContain(
        ".crx",
      );

      const stopBtn = host.querySelector<HTMLButtonElement>(
        '[data-testid="local-browser-settings-emergency-stop"]',
      )!;
      await act(async () => {
        stopBtn.click();
        await flush();
      });

      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          LOCAL_BROWSER_REVOKE_PATH,
          expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ sessionId: "lbs_settings_1", reason: "emergency_stop" }),
          }),
        );
      });
    });
  });

  describe("InlineComputerCard dual execution source badges and physical isolation", () => {
    it("strictly isolates local_browser_* from cloud hasBrowser/hasComputer and triggers 0 cloud RPC calls", async () => {
      const localBlocks: MessageBlock[] = [
        {
          kind: "steps",
          steps: [
            { label: "local_browser_snapshot", count: 1 },
            { label: "local_browser_act", count: 2 },
            { label: "local_browser_blind_fill", count: 1 },
          ],
        },
        {
          kind: "progress",
          text: "正在操作本机浏览器",
          pendingToolNames: ["local_browser_snapshot"],
        },
      ];

      const summary = extractComputerToolSummary(localBlocks);
      expect(summary).toEqual({
        matched: false,
        hasBrowser: false,
        hasComputer: false,
        callCount: 0,
        hasLocalBrowser: true,
        localBrowserStepCount: 5,
      });
      expect(hasComputerToolCall(localBlocks)).toBe(false);

      const cloudRpc: InlineComputerRpc = {
        status: vi.fn(async () => makeCloudStatus()),
        preview: vi.fn(async () => ({ image: null })),
        screenUrl: vi.fn(async () => ({ url: null })),
      };

      fetchMock
        .mockResolvedValueOnce(
          jsonResponse({
            connected: true,
            sessionId: "lbs_inline_1",
            activeOrigin: "https://oa.example.com",
            allowedOrigins: ["https://oa.example.com"],
            pendingWriteConfirm: false,
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({ revoked: true, revokedSessionId: "lbs_inline_1" }, 200),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            connected: false,
            activeOrigin: null,
            allowedOrigins: [],
            pendingWriteConfirm: false,
          }),
        );

      await act(async () => {
        root.render(
          <InlineComputerCard
            blocks={localBlocks}
            uid="u1"
            spaceId="space-personal"
            botId="bot-1"
            rpc={cloudRpc}
          />,
        );
        await flush();
      });

      await vi.waitFor(() => {
        expect(host.querySelector('[data-testid="inline-local-browser-status"]')?.textContent).toBe(
          "已连接",
        );
      });

      // Physical isolation: 0 cloud computer RPC calls
      expect(cloudRpc.status).not.toHaveBeenCalled();
      expect(cloudRpc.preview).not.toHaveBeenCalled();
      expect(cloudRpc.screenUrl).not.toHaveBeenCalled();

      expect(host.querySelector('[data-testid="inline-computer-card"]')).toBeNull();
      expect(host.querySelector('[data-testid="inline-local-browser-card"]')).toBeTruthy();
      expect(
        host.querySelector('[data-testid="inline-local-browser-source-badge"]')?.textContent,
      ).toBe("本机 Chrome");
      expect(
        host.querySelector('[data-testid="inline-local-browser-steps"]')?.textContent,
      ).toContain("5 步");

      // Quick red stop button works directly from inline card
      const quickStop = host.querySelector<HTMLButtonElement>(
        '[data-testid="inline-local-browser-stop"]',
      )!;
      await act(async () => {
        quickStop.click();
        await flush();
      });
      await vi.waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          LOCAL_BROWSER_REVOKE_PATH,
          expect.objectContaining({
            method: "POST",
            body: JSON.stringify({ sessionId: "lbs_inline_1", reason: "emergency_stop" }),
          }),
        );
      });
    });

    it("renders 「大庆云电脑」 badge on cloud computer card and distinguishes both sources in mixed turns", async () => {
      const mixedBlocks: MessageBlock[] = [
        {
          kind: "steps",
          steps: [
            { label: "local_browser_snapshot", count: 1 },
            { label: "browser_navigate", count: 2 },
          ],
        },
      ];
      const summary = extractComputerToolSummary(mixedBlocks);
      expect(summary).toEqual({
        matched: true,
        hasBrowser: true,
        hasComputer: false,
        callCount: 2,
        hasLocalBrowser: true,
        localBrowserStepCount: 1,
      });

      const cloudRpc: InlineComputerRpc = {
        status: vi.fn(async () => makeCloudStatus({ state: "running", screenAvailable: false })),
        preview: vi.fn(async () => ({ image: null })),
        screenUrl: vi.fn(async () => ({ url: null })),
      };
      fetchMock.mockResolvedValueOnce(htmlResponse("<html>404</html>", 404));

      await act(async () => {
        root.render(
          <InlineComputerCard
            blocks={mixedBlocks}
            uid="u1"
            spaceId="space-personal"
            botId="bot-1"
            rpc={cloudRpc}
          />,
        );
        await flush();
      });

      await vi.waitFor(() => {
        expect(
          host.querySelector('[data-testid="inline-computer-source-badge"]')?.textContent,
        ).toBe("大庆云电脑");
      });
      expect(
        host.querySelector('[data-testid="inline-local-browser-source-badge"]')?.textContent,
      ).toBe("本机 Chrome");
      expect(cloudRpc.status).toHaveBeenCalledTimes(1);
    });
  });

  describe("0 XSS and timer/listener hygiene", () => {
    it("escapes untrusted origin strings at runtime and contains zero unsafe DOM sinks or raw timers", async () => {
      const xssOrigin = '<img src=x onerror="window.__xss=1">';
      fetchMock.mockResolvedValueOnce(
        jsonResponse({
          connected: true,
          sessionId: "lbs_xss",
          activeOrigin: xssOrigin,
          allowedOrigins: [xssOrigin],
          pendingWriteConfirm: false,
        }),
      );

      await act(async () => {
        root.render(
          <LocalBrowserTopBarControl uid="u1" spaceId="space-personal" isPersonalSpace />,
        );
        await flush();
      });

      await vi.waitFor(() => {
        expect(
          host.querySelector<HTMLButtonElement>('[data-testid="local-browser-status-trigger"]'),
        ).toBeTruthy();
      });

      await act(async () => {
        host
          .querySelector<HTMLButtonElement>('[data-testid="local-browser-status-trigger"]')!
          .click();
        await flush();
      });

      await vi.waitFor(() => {
        expect(document.querySelector('[data-testid="local-browser-popover"]')).toBeTruthy();
      });

      expect(document.querySelector('[data-testid="local-browser-popover"] img')).toBeNull();
      expect(
        document.querySelector('[data-testid="local-browser-active-origin"]')?.textContent,
      ).toBe(xssOrigin);

      const filesToAudit = [
        path.resolve(import.meta.dirname, "client.ts"),
        path.resolve(import.meta.dirname, "LocalBrowserPairModal.tsx"),
        path.resolve(import.meta.dirname, "LocalBrowserTopBarControl.tsx"),
        path.resolve(import.meta.dirname, "LocalBrowserSettingsCard.tsx"),
        path.resolve(import.meta.dirname, "../messages/InlineComputerCard.tsx"),
      ];
      for (const file of filesToAudit) {
        const src = readFileSync(file, "utf8");
        expect(src).not.toContain("dangerouslySetInnerHTML");
        expect(src).not.toContain("innerHTML");
        expect(src).not.toMatch(/\b(?:setInterval|setTimeout)\s*\(/);
        expect(src).not.toMatch(/\baddEventListener\s*\(/);
      }
    });
  });
});
