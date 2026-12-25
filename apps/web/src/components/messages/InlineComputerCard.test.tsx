// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import type { ComputerStatus, MessageBlock } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import type { InlineComputerRpc } from "./InlineComputerCard";
import {
  extractComputerToolSummary,
  hasComputerToolCall,
  InlineComputerCard,
} from "./InlineComputerCard";

const VALID_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function makeStatus(overrides: Partial<ComputerStatus> = {}): ComputerStatus {
  return {
    botId: "bot-1",
    mode: "team",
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
    managedDesktop: { enabled: true },
    ...overrides,
  };
}

describe("InlineComputerCard", () => {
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

  function createRpc(
    statusImpl: () => Promise<ComputerStatus>,
    overrides: Partial<InlineComputerRpc> = {},
  ) {
    return {
      status: vi.fn(statusImpl),
      preview: vi.fn(async () => ({ image: VALID_PNG })),
      screenUrl: vi.fn(async () => ({ url: "/novnc/session/view/ticket-1/embed.html" })),
      ...overrides,
    };
  }

  it("matches browser_*, computer_*, fill_secret, fill_code tools and ignores unrelated or local-machine tools", () => {
    expect(
      hasComputerToolCall([{ kind: "steps", steps: [{ label: "Browser navigate", count: 1 }] }]),
    ).toBe(true);
    expect(
      hasComputerToolCall([{ kind: "steps", steps: [{ label: "browser_snapshot", count: 2 }] }]),
    ).toBe(true);
    expect(
      hasComputerToolCall([{ kind: "steps", steps: [{ label: "Computer act", count: 1 }] }]),
    ).toBe(true);
    expect(
      hasComputerToolCall([{ kind: "steps", steps: [{ label: "computer_observe", count: 1 }] }]),
    ).toBe(true);
    expect(
      hasComputerToolCall([{ kind: "steps", steps: [{ label: "Fill secret", count: 1 }] }]),
    ).toBe(true);
    expect(
      hasComputerToolCall([{ kind: "steps", steps: [{ label: "fill_code", count: 1 }] }]),
    ).toBe(true);
    expect(
      hasComputerToolCall([
        { kind: "progress", text: "正在打开页面", pendingToolNames: ["browser_act"] },
      ]),
    ).toBe(true);

    // Non-computer tools and user_computer_* local machine tools must NOT trigger cloud card.
    expect(hasComputerToolCall([{ kind: "text", text: "普通回复" }])).toBe(false);
    expect(
      hasComputerToolCall([
        {
          kind: "steps",
          steps: [
            { label: "Shell", count: 1 },
            { label: "Read file", count: 2 },
            { label: "User computer observe", count: 1 },
            { label: "user_computer_act", count: 1 },
          ],
        },
      ]),
    ).toBe(false);

    const summary = extractComputerToolSummary([
      {
        kind: "steps",
        steps: [
          { label: "Browser navigate", count: 2 },
          { label: "Computer observe", count: 1 },
        ],
      },
    ]);
    expect(summary).toEqual({
      matched: true,
      hasBrowser: true,
      hasComputer: true,
      callCount: 3,
    });
  });

  it("does not render or query RPC when no computer/browser tools were called or when disabled (public/project bot)", async () => {
    const rpc = createRpc(async () => makeStatus());
    const textOnlyBlocks: MessageBlock[] = [{ kind: "text", text: "你好，我是助手" }];
    const browserBlocks: MessageBlock[] = [
      { kind: "steps", steps: [{ label: "Browser navigate", count: 1 }] },
    ];

    await act(async () => {
      root.render(
        <InlineComputerCard
          blocks={textOnlyBlocks}
          uid="u1"
          spaceId="home"
          botId="bot-1"
          rpc={rpc}
        />,
      );
      await flush();
    });
    expect(host.querySelector('[data-testid="inline-computer-card"]')).toBeNull();
    expect(rpc.status).not.toHaveBeenCalled();
    expect(rpc.preview).not.toHaveBeenCalled();

    // Public/project bot guard: enabled={false} must suppress rendering & all RPC calls.
    await act(async () => {
      root.render(
        <InlineComputerCard
          blocks={browserBlocks}
          uid="u1"
          spaceId="project-1"
          botId="bot-1"
          enabled={false}
          rpc={rpc}
        />,
      );
      await flush();
    });
    expect(host.querySelector('[data-testid="inline-computer-card"]')).toBeNull();
    expect(rpc.status).not.toHaveBeenCalled();
    expect(rpc.preview).not.toHaveBeenCalled();
  });

  it("renders running status, live thumbnail, responsive zero-overflow layout, and fires onOpenDesktop callback", async () => {
    const onOpenDesktop = vi.fn();
    const rpc = createRpc(async () => makeStatus({ state: "running", screenAvailable: true }));
    const blocks: MessageBlock[] = [
      { kind: "steps", steps: [{ label: "Browser navigate", count: 1 }] },
      { kind: "text", text: "已打开目标网页。" },
    ];

    await act(async () => {
      root.render(
        <InlineComputerCard
          blocks={blocks}
          uid="u1"
          spaceId="home"
          botId="bot-1"
          rpc={rpc}
          onOpenDesktop={onOpenDesktop}
        />,
      );
      await flush();
    });

    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="inline-computer-status"]')?.textContent).toBe(
        "运行中",
      );
      expect(
        host.querySelector('[data-testid="inline-computer-thumbnail-img"]')?.getAttribute("src"),
      ).toBe(VALID_PNG);
    });

    const card = host.querySelector<HTMLElement>('[data-testid="inline-computer-card"]')!;
    // Zero horizontal overflow structural invariants across 390 / 1280 / 1440 viewports.
    expect(card.className).toContain("min-w-0");
    expect(card.className).toContain("max-w-full");
    expect(card.className).toContain("overflow-hidden");
    expect(card.className).toContain("sm:max-w-[460px]");

    const openBtn = host.querySelector<HTMLButtonElement>('[data-testid="inline-computer-open"]')!;
    expect(openBtn.textContent).toContain("打开大屏预览");
    expect(openBtn.disabled).toBe(false);

    await act(async () => {
      openBtn.click();
    });
    expect(onOpenDesktop).toHaveBeenCalledWith("bot-1");
  });

  it("opens standalone 92vw x 88vh DesktopScreen modal when onOpenDesktop is not provided", async () => {
    const rpc = createRpc(async () => makeStatus({ state: "running", screenAvailable: true }));
    const blocks: MessageBlock[] = [
      { kind: "steps", steps: [{ label: "computer_act", count: 1 }] },
    ];

    await act(async () => {
      root.render(
        <InlineComputerCard blocks={blocks} uid="u1" spaceId="home" botId="bot-1" rpc={rpc} />,
      );
      await flush();
    });

    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="inline-computer-open"]')).toBeTruthy();
    });

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="inline-computer-open"]')!.click();
      await flush();
    });

    expect(rpc.screenUrl).toHaveBeenCalledWith(
      { botId: "bot-1", viewOnly: true, preview: true },
      expect.anything(),
    );
    const modal = document.querySelector<HTMLElement>('[data-testid="managed-desktop-modal"]');
    expect(modal).toBeTruthy();
    expect(modal?.style.width).toBe("min(92vw, 1600px)");
    expect(modal?.style.height).toBe("88vh");
  });

  it.each(["stopped", "suspended"] as const)(
    "shows sleeping status without auto-waking or fetching preview in %s state",
    async (sleepState) => {
      const onOpenDesktop = vi.fn();
      const rpc = createRpc(async () => makeStatus({ state: sleepState, screenAvailable: false }));
      const blocks: MessageBlock[] = [
        { kind: "steps", steps: [{ label: "Fill secret", count: 1 }] },
      ];

      await act(async () => {
        root.render(
          <InlineComputerCard
            blocks={blocks}
            uid="u1"
            spaceId="home"
            botId="bot-1"
            rpc={rpc}
            onOpenDesktop={onOpenDesktop}
          />,
        );
        await flush();
      });

      await vi.waitFor(() => {
        expect(host.querySelector('[data-testid="inline-computer-status"]')?.textContent).toBe(
          "已休眠",
        );
      });

      expect(host.querySelector('[data-testid="inline-computer-sleeping"]')?.textContent).toContain(
        "云电脑已休眠",
      );
      expect(rpc.preview).not.toHaveBeenCalled();
      expect(rpc.screenUrl).not.toHaveBeenCalled();

      const openBtn = host.querySelector<HTMLButtonElement>(
        '[data-testid="inline-computer-open"]',
      )!;
      expect(openBtn.disabled).toBe(true);
      await act(async () => {
        openBtn.click();
      });
      expect(onOpenDesktop).not.toHaveBeenCalled();
      expect(rpc.screenUrl).not.toHaveBeenCalled();
    },
  );

  it("shows booting status and never fetches preview while container is starting", async () => {
    const rpc = createRpc(async () => makeStatus({ state: "booting", screenAvailable: false }));
    const blocks: MessageBlock[] = [
      { kind: "steps", steps: [{ label: "Computer observe", count: 1 }] },
    ];

    await act(async () => {
      root.render(
        <InlineComputerCard blocks={blocks} uid="u1" spaceId="home" botId="bot-1" rpc={rpc} />,
      );
      await flush();
    });

    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="inline-computer-status"]')?.textContent).toBe(
        "启动中",
      );
    });
    expect(host.querySelector('[data-testid="inline-computer-booting"]')).toBeTruthy();
    expect(rpc.preview).not.toHaveBeenCalled();
    expect(
      host.querySelector<HTMLButtonElement>('[data-testid="inline-computer-open"]')?.disabled,
    ).toBe(true);
  });

  it("skips preview fetch when running container reports screenAvailable: false", async () => {
    const onOpenDesktop = vi.fn();
    const rpc = createRpc(async () => makeStatus({ state: "running", screenAvailable: false }));
    const blocks: MessageBlock[] = [{ kind: "steps", steps: [{ label: "Browser act", count: 1 }] }];

    await act(async () => {
      root.render(
        <InlineComputerCard
          blocks={blocks}
          uid="u1"
          spaceId="home"
          botId="bot-1"
          rpc={rpc}
          onOpenDesktop={onOpenDesktop}
        />,
      );
      await flush();
    });

    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="inline-computer-status"]')?.textContent).toBe(
        "运行中",
      );
    });
    expect(rpc.preview).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="inline-computer-thumbnail-img"]')).toBeNull();
  });

  it("enforces 0 XSS (rejects non-image preview payloads, never leaks secret notes, zero dangerouslySetInnerHTML)", async () => {
    const rpc = createRpc(async () => makeStatus({ state: "running", screenAvailable: true }), {
      preview: vi.fn(async () => ({
        image: "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+",
      })),
    });
    const blocks: MessageBlock[] = [
      {
        kind: "steps",
        steps: [
          {
            label: "fill_secret",
            count: 1,
            note: "<img src=x onerror=alert(1)> SUPER_SECRET_TOKEN_999",
          },
        ],
      },
    ];

    await act(async () => {
      root.render(
        <InlineComputerCard blocks={blocks} uid="u1" spaceId="home" botId="bot-1" rpc={rpc} />,
      );
      await flush();
    });

    await vi.waitFor(() => {
      expect(host.querySelector('[data-testid="inline-computer-card"]')).toBeTruthy();
    });

    // Unsafe SVG data URI must be rejected.
    expect(host.querySelector("img")).toBeNull();
    // Secret note and HTML injection must never appear in the card DOM.
    const cardHtml = host.querySelector('[data-testid="inline-computer-card"]')!.innerHTML;
    expect(cardHtml).not.toContain("SUPER_SECRET_TOKEN_999");
    expect(cardHtml).not.toContain("onerror");

    const source = readFileSync(
      path.resolve(import.meta.dirname, "InlineComputerCard.tsx"),
      "utf8",
    );
    expect(source).not.toContain("dangerouslySetInnerHTML");
    expect(source).not.toContain("innerHTML");
    expect(source).not.toContain("animate-pulse");
  });
});
