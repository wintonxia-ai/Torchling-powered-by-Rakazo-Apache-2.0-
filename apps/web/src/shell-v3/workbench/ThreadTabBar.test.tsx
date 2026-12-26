// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RpcClient } from "../../lib/query/rpc";
import { ThreadTabBar } from "./ThreadTabBar";

const keepAlive = vi.hoisted(() => ({ active: true }));
const toastError = vi.hoisted(() => vi.fn());

vi.mock("../KeepAliveHost", () => ({
  useKeepAliveActive: () => keepAlive.active,
}));
vi.mock("@rakazo/ui-web", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/ui-web")>()),
  toast: { error: toastError },
}));

const items = [
  {
    id: "home-1",
    isHome: true,
    title: null,
    archivedAt: null,
    status: "idle",
    unread: false,
  },
  {
    id: "topic-1",
    isHome: false,
    title: "预算复核",
    archivedAt: null,
    status: "running",
    unread: false,
  },
  {
    id: "topic-2",
    isHome: false,
    title: "旧专题",
    archivedAt: "2026-12-01T00:00:00Z",
    status: "idle",
    unread: true,
  },
];

function rpcStub(listItems = items) {
  return {
    threads: {
      list: vi.fn(async ({ botId }: { botId: string }) => ({
        items: botId === "bot-2" ? [{ ...items[0], id: "home-2" }] : listItems,
      })),
      create: vi.fn(async () => ({
        id: "topic-3",
        isHome: false,
        title: null,
        archivedAt: null,
        status: "idle",
        unread: false,
      })),
      rename: vi.fn(async ({ title }: { title: string }) => ({ ...items[1], title })),
      archive: vi.fn(async () => ({ ok: true })),
      restore: vi.fn(async () => ({ ...items[2], archivedAt: null })),
    },
  } as unknown as RpcClient;
}

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  keepAlive.active = true;
  toastError.mockReset();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function renderBar(
  overrides: Partial<Extract<Parameters<typeof ThreadTabBar>[0], { rpc: RpcClient }>> = {},
) {
  const rpc = (overrides.rpc as RpcClient | undefined) ?? rpcStub();
  const navigate = vi.fn();
  const focusComposer = vi.fn();
  const onRestored = vi.fn();
  await act(async () => {
    root.render(
      <ThreadTabBar
        rpc={rpc}
        botId="bot-1"
        homeThreadId="home-1"
        navigate={navigate}
        focusComposer={focusComposer}
        onRestored={onRestored}
        {...overrides}
      />,
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
  return { rpc, navigate, focusComposer, onRestored };
}

it("pins Home, lists topic capsules, and creates a thread then focuses the composer", async () => {
  const { rpc, navigate, focusComposer } = await renderBar();
  expect(host.querySelector('[data-testid="thread-tab-home"]')?.textContent).toContain("主聊天");
  expect(host.querySelector('[data-testid="thread-tab-topic-1"]')?.textContent).toContain(
    "预算复核",
  );
  expect(host.querySelector("[data-status='running']")).toBeTruthy();
  const create = host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-create"]')!;
  expect(create.textContent).toContain("+ 新建");
  await act(async () => {
    create.click();
    await Promise.resolve();
  });
  expect(rpc.threads.create).toHaveBeenCalledWith({ botId: "bot-1" });
  expect(navigate).toHaveBeenCalledWith("/app/bot-1/chats/topic-3");
  expect(focusComposer).toHaveBeenCalled();
});

it("opens a portaled history popover, restores an archived thread, and keeps the scroller", async () => {
  const { rpc, onRestored } = await renderBar();
  const bar = host.querySelector('[data-testid="thread-tab-bar"]');
  const scroller = host.querySelector('[data-testid="thread-tab-bar"] > div');
  expect(scroller?.className).toContain("[scrollbar-width:thin]");
  expect(scroller?.className).toContain("overflow-x-auto");
  expect(scroller?.className).toContain("overflow-y-hidden");
  expect(bar?.className).not.toContain("overflow-hidden");
  expect(bar?.className).toContain("min-w-0");
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-history"]')!.click();
  });
  const popover = document.body.querySelector('[data-testid="thread-tab-history-popover"]');
  expect(popover).toBeTruthy();
  expect(bar?.contains(popover)).toBe(false);
  const restore = [...document.body.querySelectorAll("button")].find(
    (button) => button.textContent === "恢复",
  )!;
  await act(async () => {
    restore.click();
    await Promise.resolve();
  });
  expect(rpc.threads.restore).toHaveBeenCalledWith({ botId: "bot-1", threadId: "topic-2" });
  expect(onRestored).toHaveBeenCalled();
});

it("shows an archived restore banner and compact rename/archive icon buttons", async () => {
  await renderBar({ routeThreadId: "topic-2" });
  const bar = host.querySelector('[data-testid="thread-tab-bar"]');
  expect(bar?.className).not.toContain("overflow-hidden");
  expect(bar?.className).toContain("h-9");
  expect(host.querySelector('[data-testid="thread-archived-banner"]')?.textContent).toContain(
    "此会话已归档",
  );
  expect(host.querySelector('[data-testid="thread-archived-restore"]')?.textContent).toContain(
    "恢复继续对话",
  );
  await renderBar({ routeThreadId: "topic-1" });
  expect(host.querySelector('[aria-label="重命名会话"]')).toBeTruthy();
  expect(host.querySelector('[aria-label="归档会话"]')).toBeTruthy();
  expect(host.querySelector('[title="重命名会话"]')).toBeTruthy();
  expect(
    [...host.querySelectorAll("button")].some((button) => button.textContent === "重命名"),
  ).toBe(false);
});

it("closes the history popover and rename field when KeepAlive hides the slot", async () => {
  await renderBar({ routeThreadId: "topic-1" });
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-history"]')!.click();
  });
  expect(document.body.querySelector('[data-testid="thread-tab-history-popover"]')).toBeTruthy();
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="重命名会话"]')!.click();
  });
  expect(host.querySelector('input[aria-label="重命名会话"]')).toBeTruthy();
  keepAlive.active = false;
  await act(async () => {
    root.render(
      <ThreadTabBar
        rpc={rpcStub()}
        botId="bot-1"
        homeThreadId="home-1"
        routeThreadId="topic-1"
        navigate={vi.fn()}
        focusComposer={vi.fn()}
      />,
    );
  });
  expect(document.body.querySelector('[data-testid="thread-tab-history-popover"]')).toBeNull();
  expect(host.querySelector('input[aria-label="重命名会话"]')).toBeNull();
});

it("toasts when archiving a running topic returns 409", async () => {
  const rpc = rpcStub();
  rpc.threads.archive = vi.fn(async () => {
    throw new Error("409 Conflict");
  });
  await renderBar({ rpc, routeThreadId: "topic-1" });
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="归档会话"]')!.click();
    await Promise.resolve();
  });
  expect(toastError).toHaveBeenCalledWith("409 Conflict");
});

it("clears leftover capsules when the bot changes", async () => {
  const rpc = rpcStub();
  await renderBar({ rpc });
  expect(host.querySelector('[data-testid="thread-tab-topic-1"]')).toBeTruthy();
  await act(async () => {
    root.render(
      <ThreadTabBar
        rpc={rpc}
        botId="bot-2"
        homeThreadId="home-2"
        navigate={vi.fn()}
        focusComposer={vi.fn()}
      />,
    );
  });
  expect(host.querySelector('[data-testid="thread-tab-topic-1"]')).toBeNull();
  await act(async () => {
    await Promise.resolve();
  });
  expect(rpc.threads.list).toHaveBeenCalledWith({
    botId: "bot-2",
    includeArchived: true,
    limit: 100,
  });
});

it("closes the history popover on Escape", async () => {
  await renderBar();
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-history"]')!.click();
  });
  expect(document.body.querySelector('[data-testid="thread-tab-history-popover"]')).toBeTruthy();
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });
  expect(document.body.querySelector('[data-testid="thread-tab-history-popover"]')).toBeNull();
});
