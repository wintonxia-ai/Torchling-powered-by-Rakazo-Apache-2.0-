// @vitest-environment jsdom
import { withEventMeta } from "@orpc/client";
import type { Deferred } from "@rakazo/core/test-async";
import { deferred, flush } from "@rakazo/core/test-async";
import type * as UiWeb from "@rakazo/ui-web";
import { toast } from "@rakazo/ui-web";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider, spaceQueries } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";

const api = vi.hoisted(() => ({
  boards: { subscribe: vi.fn() },
  bots: { list: vi.fn() },
  tickets: {
    list: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
    comment: vi.fn(),
    comments: vi.fn(),
    remove: vi.fn(),
  },
}));
vi.mock("../../lib/query/rpc", () => ({
  rpc: api,
  rpcForSpace: () => api,
  createSpaceRpc: () => api,
  selectedSpaceId: () => null,
}));
vi.mock("../../lib/locale/relative-time", () => ({ formatRelativeTime: () => "5m ago" }));
vi.mock("../../components/WindowChrome", () => ({ WindowChrome: () => null }));
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => text + part + String(values[index] ?? ""), "");
  return { useLingui: () => ({ t }), Trans: ({ children }: { children: ReactNode }) => children };
});
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children?: ReactNode }) => (
    <div data-testid="chat-markdown">{children}</div>
  ),
}));
vi.mock("@rakazo/ui-web", async (importOriginal) => {
  const actual = await importOriginal<typeof UiWeb>();
  const Container = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ...actual,
    Button: (props: ComponentProps<"button">) => <button {...props} />,
    Dialog: ({
      children,
      disablePointerDismissal,
      onOpenChange,
    }: {
      children?: ReactNode;
      disablePointerDismissal?: boolean;
      onOpenChange: (open: boolean) => void;
    }) => (
      <div>
        {children}
        <button
          type="button"
          aria-label="Dialog backdrop"
          onClick={() => {
            if (!disablePointerDismissal) onOpenChange(false);
          }}
        />
        <button type="button" aria-label="Close" onClick={() => onOpenChange(false)} />
      </div>
    ),
    DialogContent: Container,
    DialogHeader: Container,
    DialogTitle: Container,
    Input: (props: ComponentProps<"input">) => <input {...props} />,
    Textarea: (props: ComponentProps<"textarea">) => <textarea {...props} />,
    toast: { error: vi.fn() },
  };
});

import { BoardPage } from "./Board";

/** Query results reach components on a timer, real or fake. */
async function settle() {
  await act(async () => {
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
    else await flush();
  });
}

function bot(id: string, name: string) {
  return { id, name };
}

function ticket(
  title: string,
  id: string,
  status = "todo",
  ref = "RAK-1",
  assigneeBotId: string | null = null,
  description: string | null = null,
) {
  return {
    id,
    boardId: "board-1",
    spaceId: "space-1",
    number: 1,
    ref,
    title,
    description,
    status,
    priority: "normal",
    assigneeBotId,
    createdByBotId: null,
    createdByUserId: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    completedAt: null,
  };
}

let client: QueryClient;
beforeEach(() => {
  // Retry and reconnect waits are jittered; pin them to their unjittered values.
  vi.spyOn(Math, "random").mockReturnValue(0);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

async function renderBoard(
  stream?: AsyncIterable<{ ticketId?: string }>,
  refusal?: unknown,
  entry = "/app/board",
  embedded = false,
) {
  api.boards.subscribe.mockReset();
  api.boards.subscribe.mockResolvedValue(
    stream ?? {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }),
    },
  );
  if (refusal) api.boards.subscribe.mockRejectedValueOnce(refusal);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <BoardPage embedded={embedded} />
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  // Let query results reach the screen.
  await settle();
  return {
    container,
    async cleanup() {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

it.each(["/app/board", "/app/board?view=table"])(
  "shows loading until the first ticket list confirms %s is empty",
  async (entry) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
    const firstList = deferred<{ tickets: ReturnType<typeof ticket>[] }>();
    api.tickets.list.mockReset().mockReturnValue(firstList.promise);
    const page = await renderBoard(undefined, undefined, entry);
    try {
      expect(page.container.textContent).not.toContain("No tickets yet");
      expect(page.container.querySelector('[role="status"][aria-label="Loading"]')).not.toBeNull();

      await act(async () => firstList.resolve({ tickets: [] }));
      await settle();
      expect(page.container.querySelector('[data-slot="spinner"]')).toBeNull();
      expect(page.container.textContent).toContain("No tickets yet");
    } finally {
      await page.cleanup();
      vi.unstubAllGlobals();
    }
  },
);

it("does not show loading or an empty board after the first ticket list fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockRejectedValue(new Error("Tickets unavailable"));
  const page = await renderBoard();
  try {
    expect(page.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Tickets unavailable",
    );
    expect(page.container.querySelector('[data-slot="spinner"]')).toBeNull();
    expect(page.container.textContent).not.toContain("No tickets yet");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("renders status columns and opens a ticket with comments", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1", "Details")],
  });
  api.tickets.comments.mockResolvedValue([
    {
      id: "comment-1",
      body: "Ready",
      authorName: "Board tester",
      createdAt: "2026-10-10T10:00:00Z",
    },
    { id: "comment-2", body: "Reviewed", authorName: "Helper", createdAt: "2026-10-10T10:01:00Z" },
  ]);
  const page = await renderBoard();
  try {
    expect(
      Array.from(page.container.querySelectorAll("h2")).map((node) => node.textContent),
    ).toEqual(["To do", "In progress", "In review", "Blocked", "Done", "Won't do"]);
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    await settle();
    expect(page.container.querySelector('[data-testid="ticket-description"]')?.textContent).toBe(
      "Details",
    );
    expect(page.container.querySelector('[data-testid="ticket-comments"]')?.textContent).toContain(
      "Ready",
    );
    const comments = page.container.querySelector('[data-testid="ticket-comments"]')!;
    expect(comments.textContent).toContain("Board tester");
    expect(comments.textContent).toContain("Helper");
    expect(Array.from(comments.querySelectorAll("time")).map((node) => node.textContent)).toEqual([
      "5m ago",
      "5m ago",
    ]);
    expect(
      Array.from(page.container.querySelectorAll('form [role="combobox"]')).every((node) =>
        node.classList.contains("w-full"),
      ),
    ).toBe(true);
    const submitButtons = page.container.querySelectorAll('button[type="submit"]');
    expect(Array.from(submitButtons).map((node) => node.textContent)).toEqual(["Comment"]);
    expect(api.tickets.comments).toHaveBeenCalledWith({ ticketId: "ticket-1" }, expect.anything());
  } finally {
    await page.cleanup();
  }
});

it("returns a dragged ticket to its column when the status change fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  const moving = deferred();
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(moving.promise);
  const page = await renderBoard();
  try {
    const card = () => page.container.querySelector('[data-testid="board-card-ticket-1"]')!;
    const done = page.container.querySelector('[aria-labelledby="board-column-done"]')!;
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type),
    };
    const dragEvent = (type: string) =>
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer });

    await act(async () => card().dispatchEvent(dragEvent("dragstart")));
    await act(async () => done.dispatchEvent(dragEvent("drop")));
    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
      id: "ticket-1",
      status: "done",
    });
    expect(card().parentElement).toBe(done);
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    const status = page.container.querySelector<HTMLButtonElement>('[id$="-status"]')!;
    expect(status.textContent).toBe("Done");
    expect(status.disabled).toBe(true);

    await act(async () => moving.reject(new TypeError("Failed to fetch")));
    expect(card().parentElement?.getAttribute("aria-labelledby")).toBe("board-column-todo");
    expect(status.textContent).toBe("To do");
    expect(status.disabled).toBe(false);
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Could not reach the server");
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("embeds the goals table and opens the real ticket form in place", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1", "Details")],
  });
  const page = await renderBoard(undefined, undefined, "/w/tasks/goals?spaceId=home", true);
  try {
    expect(page.container.querySelector("tbody")?.textContent).toContain("Ship");
    expect(page.container.querySelector('a[href="/app"]')).toBeNull();
    const create = [...page.container.querySelectorAll("button")].find(
      (button) => button.textContent === "新建目标工单",
    );
    await act(async () => create!.click());
    expect(page.container.querySelector('input[id$="-title"]')).toBeTruthy();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("creates a ticket without a status picker", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  api.tickets.create.mockResolvedValue({});
  const page = await renderBoard();
  try {
    expect(page.container.textContent).toContain("No tickets yet");
    await act(async () =>
      Array.from(page.container.querySelectorAll("button"))
        .find((button) => button.textContent === "New ticket")!
        .click(),
    );
    expect(
      Array.from(page.container.querySelectorAll("label")).map((label) => label.textContent),
    ).not.toContain("Status");
    const input = page.container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Launch",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      page.container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.create).toHaveBeenCalledWith({
      title: "Launch",
      description: "",
      assigneeBotId: "bot-1",
      priority: "normal",
    });
  } finally {
    await page.cleanup();
  }
});

function liveStream() {
  let pending: Deferred<IteratorResult<{ ticketId?: string }>> | undefined;
  return {
    stream: {
      [Symbol.asyncIterator]: () => ({
        next: () => {
          pending = deferred();
          return pending.promise;
        },
      }),
    },
    frame: (id: string, spaceId = "home") =>
      pending?.resolve({
        done: false,
        value: withEventMeta(
          { spaceId, createdAt: new Date().toISOString(), ticketId: undefined },
          { id },
        ),
      }),
    event: (ticketId: string) => pending?.resolve({ done: false, value: { ticketId } }),
    end: () => pending?.resolve({ done: true, value: undefined }),
    error: () => pending?.reject(new Error("Disconnected")),
  };
}

it("saves only edits and refreshes comments for the open ticket", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper"), bot("bot-2", "Other")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1", "Details")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([{ id: "comment-1", body: "Ready" }]);
  api.tickets.update.mockReset().mockResolvedValue({});
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    await settle();
    const description = page.container.querySelector<HTMLTextAreaElement>(
      '[data-testid="ticket-description"]',
    )!;
    async function editDescription(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          description,
          value,
        );
        description.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await editDescription("Draft details");
    const calls = api.tickets.comments.mock.calls.length;
    await act(async () => live.event("ticket-2"));
    expect(api.tickets.comments).toHaveBeenCalledTimes(calls);
    api.tickets.comments.mockResolvedValue([{ id: "comment-2", body: "Bot progress" }]);
    api.tickets.list.mockResolvedValue({
      tickets: [ticket("Ship", "ticket-1", "doing", "RAK-1", "bot-2", "Bot updated the details")],
    });
    await act(async () => live.event("ticket-1"));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));
    await settle();
    expect(page.container.querySelector('[data-testid="ticket-comments"]')?.textContent).toContain(
      "Bot progress",
    );
    expect(description.value).toBe("Draft details");
    await editDescription("Details");
    expect(description.value).toBe("Bot updated the details");

    const input = page.container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "Ship today",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      page.container
        .querySelector("form")!
        .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.update).toHaveBeenCalledWith({ id: "ticket-1", title: "Ship today" });
  } finally {
    await page.cleanup();
  }
});

it("aborts the old subscription on a space or identity change and ignores late frames", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const first = liveStream();
  const second = liveStream();
  const third = liveStream();
  api.boards.subscribe
    .mockReset()
    .mockResolvedValueOnce(first.stream)
    .mockResolvedValueOnce(second.stream)
    .mockResolvedValueOnce(third.stream);
  api.bots.list.mockReset().mockResolvedValue([]);
  api.tickets.list.mockReset();
  const rootNode = document.createElement("div");
  const root = createRoot(rootNode);
  async function switchTo(user: string, space: string, title: string) {
    api.tickets.list.mockResolvedValueOnce({
      tickets: [{ ...ticket(title, "same-id"), spaceId: space }],
    });
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <QueryUserProvider value={user}>
            <SpaceRpcProvider spaceId={space}>
              <MemoryRouter>
                <BoardPage embedded />
              </MemoryRouter>
            </SpaceRpcProvider>
          </QueryUserProvider>
        </QueryClientProvider>,
      ),
    );
    await settle();
    expect(rootNode.textContent).toContain(title);
  }
  try {
    await switchTo("alice", "one", "First project");
    await switchTo("alice", "two", "Second project");
    expect(api.boards.subscribe.mock.calls[0]?.[1].signal.aborted).toBe(true);
    expect(rootNode.textContent).not.toContain("First project");
    await switchTo("bob", "two", "Another account");
    expect(api.boards.subscribe.mock.calls[1]?.[1].signal.aborted).toBe(true);
    expect(api.boards.subscribe.mock.calls[2]?.[1].signal.aborted).toBe(false);
    expect(rootNode.textContent).not.toContain("Second project");
    await act(async () => {
      first.frame("invalidate", "one");
      second.frame("invalidate", "two");
      third.frame("invalidate", "one");
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(api.tickets.list).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("quietly receives three 20-second heartbeats over 65 seconds without reading again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  api.bots.list.mockReset().mockResolvedValue([]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    for (let i = 0; i < 3; i++) {
      await act(async () => vi.advanceTimersByTimeAsync(20_000));
      await act(async () => live.frame("heartbeat"));
    }
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(1);
    expect(api.boards.subscribe.mock.calls[0]?.[1].signal.aborted).toBe(false);
    expect(api.tickets.list).toHaveBeenCalledTimes(1);
    expect(api.bots.list).toHaveBeenCalledTimes(1);
    expect(invalidate).not.toHaveBeenCalled();
    await act(async () => live.frame("invalidate"));
    await act(async () => vi.advanceTimersByTimeAsync(80));
    expect(api.tickets.list).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: spaceQueries(null, null).tickets.comments.key(),
    });
  } finally {
    await page.cleanup();
    vi.useRealTimers();
  }
});

it("joins the opening read and merges a burst into one trailing read per flight", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  api.bots.list.mockResolvedValue([]);
  const first = deferred<{ tickets: never[] }>();
  const second = deferred<{ tickets: never[] }>();
  api.tickets.list
    .mockReset()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockResolvedValue({ tickets: [] });
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const live = liveStream();
  const page = await renderBoard(live.stream);
  const burst = async () => {
    for (let n = 0; n < 4; n++) await act(async () => live.event("ticket-1"));
    await act(async () => vi.advanceTimersByTimeAsync(80));
  };
  try {
    await burst();
    expect(api.tickets.list).toHaveBeenCalledTimes(1);
    await act(async () => first.resolve({ tickets: [] }));
    expect(api.tickets.list).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledOnce();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: spaceQueries(null, null).tickets.comments.queryKey({
        input: { ticketId: "ticket-1" },
      }),
    });
    await burst();
    await burst();
    expect(api.tickets.list).toHaveBeenCalledTimes(2);
    await act(async () => second.resolve({ tickets: [] }));
    expect(api.tickets.list).toHaveBeenCalledTimes(3);
    await act(async () => live.event("ticket-2"));
    await page.cleanup();
    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(api.tickets.list).toHaveBeenCalledTimes(3);
    expect(api.boards.subscribe.mock.calls[0]?.[1].signal.aborted).toBe(true);
  } finally {
    if (page.container.isConnected) await page.cleanup();
    vi.useRealTimers();
  }
});

it("reuses the fresh board on a same-space return and hides tickets on stream refusal", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockReset().mockResolvedValue([]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [ticket("Cached", "t")] });
  const first = await renderBoard();
  await first.cleanup();
  const second = await renderBoard();
  expect(second.container.textContent).toContain("Cached");
  expect(api.tickets.list).toHaveBeenCalledTimes(1);
  expect(api.bots.list).toHaveBeenCalledTimes(1);
  await second.cleanup();
  const denied = await renderBoard(undefined, Object.assign(Error("Rejected"), { status: 403 }));
  try {
    expect(denied.container.textContent).not.toContain("Cached");
    expect(
      client.getQueryData(spaceQueries(null, null).tickets.list.queryKey({ input: {} })),
    ).toBeUndefined();
  } finally {
    await denied.cleanup();
  }
});

it.each(["end", "error"] as const)(
  "reconnects after subscription %s and stops on unmount",
  async (failure) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers();
    api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
    api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
    const live = liveStream();
    const page = await renderBoard(live.stream);
    try {
      const reconnected = liveStream();
      api.boards.subscribe.mockResolvedValue(reconnected.stream);
      await act(async () => live[failure]());
      const calls = api.tickets.list.mock.calls.length;
      api.tickets.list.mockResolvedValue({ tickets: [ticket("After reconnect", "ticket-1")] });
      await act(async () => vi.advanceTimersByTimeAsync(1_000));
      await settle();
      expect(api.boards.subscribe).toHaveBeenCalledTimes(2);
      expect(api.tickets.list).toHaveBeenCalledTimes(calls + 1);
      await act(async () => {
        await vi.waitFor(() => expect(page.container.textContent).toContain("After reconnect"));
      });
      await act(async () => reconnected.end());
      await page.cleanup();
      await act(async () => vi.advanceTimersByTimeAsync(5_000));
      expect(api.boards.subscribe).toHaveBeenCalledTimes(2);
      expect(api.boards.subscribe.mock.calls[1]![1].signal.aborted).toBe(true);
    } finally {
      if (page.container.isConnected) await page.cleanup();
      vi.useRealTimers();
    }
  },
);

it.each([
  [403, 1],
  [404, 1],
  [503, 2],
])("after a %i subscribing, reconnect attempts total %i", async (status, attempts) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  api.bots.list.mockResolvedValue([]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const page = await renderBoard(undefined, Object.assign(new Error("Refused"), { status }));
  try {
    await act(async () => vi.advanceTimersByTimeAsync(5_000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(attempts);
  } finally {
    await page.cleanup();
    vi.useRealTimers();
  }
});

it("backs off while subscribing keeps failing, up to the cap", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  api.bots.list.mockResolvedValue([]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const page = await renderBoard(undefined, new Error("Down"));
  api.boards.subscribe.mockRejectedValue(new Error("Down"));
  try {
    expect(api.boards.subscribe).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(1_999));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(3);
    await act(async () => vi.advanceTimersByTimeAsync(3_999));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(3);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(4);
    // 8 s, then 16 s, then every later wait sits at the 30 s cap.
    await act(async () => vi.advanceTimersByTimeAsync(8_000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(5);
    await act(async () => vi.advanceTimersByTimeAsync(16_000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(6);
    await act(async () => vi.advanceTimersByTimeAsync(29_999));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(6);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(7);
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(8);
  } finally {
    if (page.container.isConnected) await page.cleanup();
    vi.useRealTimers();
  }
});

it("starts its subscribe backoff over after the board stream opened and dropped", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  api.bots.list.mockResolvedValue([]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const live = liveStream();
  const page = await renderBoard(live.stream, new Error("Down"));
  api.boards.subscribe.mockRejectedValueOnce(new Error("Down"));
  try {
    expect(api.boards.subscribe).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(3);
    await settle();
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
    // The opened stream ends cleanly; the next open follows at once.
    api.boards.subscribe.mockRejectedValue(new Error("Down"));
    await act(async () => live.end());
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(4);
    // The outage starts from the first wait again, not from the earlier failures.
    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(4);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(api.boards.subscribe).toHaveBeenCalledTimes(5);
  } finally {
    if (page.container.isConnected) await page.cleanup();
    vi.useRealTimers();
  }
});

it("renders the back control as a plain link", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  const page = await renderBoard();
  try {
    const back = page.container.querySelector('a[href="/app"]');
    if (!back) throw new Error("Missing back link");
    expect(back.hasAttribute("type")).toBe(false);
    expect(back.hasAttribute("role")).toBe(false);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("reopens with cached tickets and refreshes them in the background", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [ticket("Cached", "ticket-1")] });
  const first = await renderBoard();
  expect(first.container.textContent).toContain("Cached");
  await first.cleanup();
  await client.invalidateQueries();

  let finish: Deferred<{ tickets: ReturnType<typeof ticket>[] }> | undefined;
  api.tickets.list.mockImplementation(() => {
    finish = deferred();
    return finish.promise;
  });
  const page = await renderBoard();
  try {
    // Painted from the cache while the refresh is still out.
    expect(page.container.textContent).toContain("Cached");
    expect(page.container.querySelector('[data-slot="spinner"]')).toBeNull();
    expect(page.container.textContent).not.toContain("No tickets yet");
    await act(async () => finish?.resolve({ tickets: [ticket("Fresh", "ticket-1")] }));
    await act(async () => {
      await vi.waitFor(() => expect(page.container.textContent).toContain("Fresh"));
    });
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});
