// @vitest-environment jsdom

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
    event: (ticketId: string) => pending?.resolve({ done: false, value: { ticketId } }),
    end: () => pending?.resolve({ done: true, value: undefined }),
    error: () => pending?.reject(new Error("Disconnected")),
  };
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

async function openTicketAndTypeComment(page: { container: HTMLElement }, text: string) {
  await act(async () =>
    (
      page.container.querySelector('[data-testid="board-card-open-ticket-1"]') as HTMLButtonElement
    ).click(),
  );
  await settle();
  const box = page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return box;
}

async function openTicketAndComment(page: { container: HTMLElement }, text: string) {
  const box = await openTicketAndTypeComment(page, text);
  const form = box.closest("form")!;
  await act(async () =>
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
}

function commentsText(page: { container: HTMLElement }) {
  return page.container.querySelector('[data-testid="ticket-comments"]')?.textContent ?? "";
}

it("shows every comment when one is posted before the first read lands", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  const posted = { id: "comment-2", body: "New note", createdAt: "2026-10-10T10:01:00Z" };
  const earlier = { id: "comment-1", body: "Ready", createdAt: "2026-10-10T10:00:00Z" };
  // The first read never answers; the read after posting has both.
  api.tickets.comments
    .mockReset()
    .mockImplementationOnce(() => new Promise(() => undefined))
    .mockResolvedValue([earlier, posted]);
  api.tickets.comment.mockReset().mockResolvedValue(posted);
  const page = await renderBoard();
  try {
    await openTicketAndComment(page, "New note");
    await settle();
    await vi.waitFor(() => {
      expect(commentsText(page)).toContain("Ready");
      expect(commentsText(page)).toContain("New note");
    });
  } finally {
    await page.cleanup();
  }
});

it("does not repeat a posted comment a refresh already brought", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  const earlier = { id: "comment-1", body: "Ready", createdAt: "2026-10-10T10:00:00Z" };
  const posted = { id: "comment-2", body: "New note", createdAt: "2026-10-10T10:01:00Z" };
  api.tickets.comments.mockReset().mockResolvedValue([earlier]);
  let answerPost!: Deferred<typeof posted>;
  api.tickets.comment.mockReset().mockImplementation(() => {
    answerPost = deferred();
    return answerPost.promise;
  });
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    await openTicketAndComment(page, "New note");
    // A live refresh lands with the new comment before the post answers.
    api.tickets.comments.mockResolvedValue([earlier, posted]);
    await act(async () => live.event("ticket-1"));
    await settle();
    expect(commentsText(page)).toContain("New note");
    // Every later read hangs, so only the post's own write can change the list now.
    api.tickets.comments.mockImplementation(() => new Promise(() => undefined));
    await act(async () => answerPost.resolve(posted));
    await settle();
    expect(commentsText(page).split("New note")).toHaveLength(2);
  } finally {
    await page.cleanup();
  }
});

async function openNewTicket(page: { container: HTMLElement }, title: string) {
  await act(async () =>
    Array.from(page.container.querySelectorAll("button"))
      .find((button) => button.textContent === "New ticket")!
      .click(),
  );
  const input = page.container.querySelector<HTMLInputElement>('input[id$="-title"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, title);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const form = page.container.querySelector("form")!;
  return {
    submit: () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    create: () =>
      Array.from(page.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Create",
      ),
  };
}

it("keeps an unsaved title when the new ticket dialog backdrop is clicked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({ tickets: [] });
  const page = await renderBoard();
  try {
    await openNewTicket(page, "Launch");
    await act(async () =>
      page.container.querySelector<HTMLButtonElement>('[aria-label="Dialog backdrop"]')!.click(),
    );
    expect(page.container.querySelector<HTMLInputElement>('input[id$="-title"]')?.value).toBe(
      "Launch",
    );
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps an unsaved comment when the existing ticket dialog backdrop is clicked", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  const page = await renderBoard();
  try {
    await openTicketAndTypeComment(page, "A draft comment");
    await act(async () =>
      page.container.querySelector<HTMLButtonElement>('[aria-label="Dialog backdrop"]')!.click(),
    );
    expect(
      page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')?.value,
    ).toBe("A draft comment");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("creates one ticket when submitted twice, holds the form meanwhile, then lists it and closes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  const creating = deferred<object>();
  api.tickets.create.mockReset().mockReturnValue(creating.promise);
  const page = await renderBoard();
  try {
    const form = await openNewTicket(page, "Launch");
    await act(async () => {
      form.submit();
      form.submit();
    });
    expect(api.tickets.create).toHaveBeenCalledTimes(1);
    expect(form.create()?.disabled).toBe(true);

    const reads = api.tickets.list.mock.calls.length;
    api.tickets.list.mockResolvedValue({ tickets: [ticket("Launch", "ticket-1")] });
    await act(async () => creating.resolve({}));
    await settle();
    expect(api.tickets.list).toHaveBeenCalledTimes(reads + 1);
    expect(form.create()).toBeUndefined();
    expect(page.container.querySelector('[data-testid="board-card-ticket-1"]')).not.toBeNull();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("shows why a ticket was not saved and offers the form again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  api.tickets.create.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  const page = await renderBoard();
  try {
    const form = await openNewTicket(page, "Launch");
    await act(async () => form.submit());
    await settle();
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not reach the server",
    );
    expect(form.create()?.disabled).toBe(false);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("closes a saved ticket even when the board cannot be read again", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [] });
  api.tickets.create.mockReset().mockResolvedValue({});
  const page = await renderBoard();
  try {
    const form = await openNewTicket(page, "Launch");
    api.tickets.list.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => form.submit());
    await settle();
    // Left open with an error, a second Create would add the ticket twice.
    expect(form.create()).toBeUndefined();
    expect(api.tickets.create).toHaveBeenCalledTimes(1);
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

async function selectHighPriority(container: HTMLElement) {
  const priority = container.querySelector<HTMLButtonElement>('[id$="-priority"]')!;
  await act(async () => priority.click());
  const high = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (option) => option.textContent === "High",
  )!;
  await act(async () => high.click());
  return priority;
}

it("keeps a live ticket update when an older save response has the same timestamp", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const saved = { ...original, priority: "high" };
  const liveTicket = { ...saved, title: "Ship today", status: "doing" };
  const response = deferred<typeof saved>();
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(response.promise);
  const live = liveStream();
  const page = await renderBoard(live.stream);
  try {
    const card = () =>
      page.container.querySelector<HTMLElement>('[data-testid="board-card-ticket-1"]')!;
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    const priority = await selectHighPriority(page.container);

    api.tickets.list.mockResolvedValue({ tickets: [liveTicket] });
    await act(async () => live.event(original.id));
    await settle();
    expect(card().textContent).toContain("Ship today");

    api.tickets.list.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => response.resolve(saved));
    await settle();
    expect(priority.disabled).toBe(false);
    expect(card().textContent).toContain("Ship today");
    expect(card().parentElement?.getAttribute("aria-labelledby")).toBe("board-column-doing");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("reports a failed dropdown save after the ticket dialog closes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(toast.error).mockClear();
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const response = deferred();
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(response.promise);
  const page = await renderBoard();
  try {
    const card = page.container.querySelector<HTMLElement>('[data-testid="board-card-ticket-1"]')!;
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    await selectHighPriority(page.container);
    const close = page.container.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    await act(async () => close.click());
    expect(page.container.querySelector('[id$="-priority"]')).toBeNull();

    await act(async () => response.reject(new TypeError("Failed to fetch")));
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Could not reach the server");
    expect(card.textContent).not.toContain("High");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("clears an earlier comment error before saving a dropdown choice", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const updated = { ...original, priority: "high" };
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.comment.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  api.tickets.update.mockReset().mockImplementation(async () => {
    api.tickets.list.mockResolvedValue({ tickets: [updated] });
    return updated;
  });
  const page = await renderBoard();
  try {
    await openTicketAndComment(page, "A draft comment");
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not reach the server",
    );

    const priority = await selectHighPriority(page.container);
    await settle();

    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
      id: "ticket-1",
      priority: "high",
    });
    expect(priority.textContent).toBe("High");
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
    expect(
      page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]')?.value,
    ).toBe("A draft comment");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("holds the comment box while a comment posts, and says when it fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  const posting = deferred<object>();
  api.tickets.comment.mockReset().mockReturnValue(posting.promise);
  const page = await renderBoard();
  try {
    await openTicketAndComment(page, "New note");
    const box = page.container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Comment"]');
    const post = () =>
      Array.from(page.container.querySelectorAll("button")).find(
        (button) => button.textContent === "Comment",
      );
    expect(post()?.disabled).toBe(true);
    await act(async () =>
      box!.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.comment).toHaveBeenCalledTimes(1);

    await act(async () => posting.reject(new TypeError("Failed to fetch")));
    await settle();
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(
      "Could not reach the server",
    );
    expect(post()?.disabled).toBe(false);
    expect(box?.value).toBe("New note");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("changes card status from the quick dropdown and rolls back with a toast when it fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(toast.error).mockClear();
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  const moving = deferred();
  api.tickets.list.mockReset().mockResolvedValue({ tickets: [original] });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.update.mockReset().mockReturnValue(moving.promise);
  const page = await renderBoard();
  try {
    const trigger = page.container.querySelector<HTMLElement>(
      '[role="combobox"][aria-label="流转状态 RAK-1"]',
    );
    if (!trigger) throw new Error("missing quick status select");
    await act(async () => trigger.click());
    const done = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find(
      (option) => option.textContent === "Done",
    );
    if (!done) throw new Error("missing Done option");
    await act(async () => done.click());
    expect(api.tickets.update).toHaveBeenCalledExactlyOnceWith({
      id: "ticket-1",
      status: "done",
    });
    const card = () => page.container.querySelector('[data-testid="board-card-ticket-1"]')!;
    expect(card().parentElement?.getAttribute("aria-labelledby")).toBe("board-column-done");

    await act(async () => moving.reject(new TypeError("Failed to fetch")));
    expect(card().parentElement?.getAttribute("aria-labelledby")).toBe("board-column-todo");
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Could not reach the server");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("deletes a card only after confirmation, removes it from the board and closes the dialog", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  const original = ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1");
  let removed = false;
  api.tickets.list
    .mockReset()
    .mockImplementation(async () => ({ tickets: removed ? [] : [original] }));
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.remove.mockReset().mockImplementation(async () => {
    removed = true;
    return { ok: true };
  });
  const page = await renderBoard();
  try {
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    await settle();
    const removeButton = Array.from(page.container.querySelectorAll("button")).find(
      (button) => button.textContent === "删除卡片",
    );
    if (!removeButton) throw new Error("missing delete card button");
    await act(async () => removeButton.click());
    expect(api.tickets.remove).not.toHaveBeenCalled();
    const confirm = Array.from(page.container.querySelectorAll("button")).find(
      (button) => button.textContent === "确认删除",
    );
    if (!confirm) throw new Error("missing delete confirmation");
    await act(async () => confirm.click());
    await settle();
    expect(api.tickets.remove).toHaveBeenCalledExactlyOnceWith({ id: "ticket-1" });
    expect(page.container.querySelector('[data-testid="board-card-ticket-1"]')).toBeNull();
    expect(page.container.querySelector('input[id$="-title"]')).toBeNull();
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps the card and shows the error when deleting a card fails", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  api.tickets.remove.mockReset().mockRejectedValue(new Error("Ticket cannot be removed"));
  const page = await renderBoard();
  try {
    await act(async () =>
      (
        page.container.querySelector(
          '[data-testid="board-card-open-ticket-1"]',
        ) as HTMLButtonElement
      ).click(),
    );
    await settle();
    await act(async () =>
      Array.from(page.container.querySelectorAll("button"))
        .find((button) => button.textContent === "删除卡片")!
        .click(),
    );
    await act(async () =>
      Array.from(page.container.querySelectorAll("button"))
        .find((button) => button.textContent === "确认删除")!
        .click(),
    );
    await settle();
    expect(page.container.querySelector('[data-testid="board-card-ticket-1"]')).not.toBeNull();
    expect(page.container.querySelector('[role="alert"]')?.textContent).toContain(
      "Ticket cannot be removed",
    );
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});

it("keeps a comment typed while the last one posts, then clears an unchanged box", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  api.bots.list.mockResolvedValue([bot("bot-1", "Helper")]);
  api.tickets.list.mockReset().mockResolvedValue({
    tickets: [ticket("Ship", "ticket-1", "todo", "RAK-1", "bot-1")],
  });
  api.tickets.comments.mockReset().mockResolvedValue([]);
  const posted = { id: "comment-1", body: "", authorName: "Board tester", createdAt: "" };
  let posting!: Deferred<typeof posted>;
  api.tickets.comment.mockReset().mockImplementation(() => {
    posting = deferred();
    return posting.promise;
  });
  const page = await renderBoard();
  try {
    const box = await openTicketAndTypeComment(page, "First note");
    await act(async () =>
      box.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.comment).toHaveBeenCalledExactlyOnceWith({
      ticketId: "ticket-1",
      body: "First note",
    });

    // The next comment is typed while the first is still in flight.
    async function retype(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          box,
          value,
        );
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await retype("Second note, already here");
    api.tickets.comments.mockResolvedValue([{ ...posted, body: "First note" }]);
    await act(async () =>
      posting.resolve({ ...posted, body: "First note", createdAt: "2026-10-10T10:01:00Z" }),
    );
    await settle();
    expect(box.value).toBe("Second note, already here");

    // A box still holding exactly what was sent empties when the post lands.
    await act(async () =>
      box.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
    );
    expect(api.tickets.comment).toHaveBeenCalledTimes(2);
    expect(api.tickets.comment).toHaveBeenLastCalledWith({
      ticketId: "ticket-1",
      body: "Second note, already here",
    });
    api.tickets.comments.mockResolvedValue([
      { ...posted, body: "First note" },
      { ...posted, id: "comment-2", body: "Second note, already here" },
    ]);
    await act(async () =>
      posting.resolve({
        ...posted,
        id: "comment-2",
        body: "Second note, already here",
        createdAt: "2026-10-10T10:02:00Z",
      }),
    );
    await settle();
    expect(commentsText(page)).toContain("Second note, already here");
    expect(box.value).toBe("");
  } finally {
    await page.cleanup();
    vi.unstubAllGlobals();
  }
});
