// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { Dialogue } from "./Dialogue";

let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const request = vi.fn<typeof fetch>();
const messages = [{ id: "a", body: "合成消息", createdAt: "2026-12-14T00:10:00Z", mine: false }];
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset());
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function show(peer: string) {
  await act(async () =>
    root.render(
      <MemoryRouter>
        <Dialogue uid="me" peer={peer} key={peer} other={{ id: peer, name: "示例同事" }} />
      </MemoryRouter>,
    ),
  );
}
const log = () => host.querySelector<HTMLDivElement>('[role="log"]')!;
it.each([
  [403, "无权查看此会话"],
  [404, "会话尚未创建"],
  [500, "会话加载失败"],
] as const)("explains a %s without leaking server codes or retrying", async (status, text) => {
  request.mockResolvedValueOnce(Response.json({ error: "PRIVATE_ERROR" }, { status }));
  await show("peer");
  await vi.waitFor(async () => {
    await act(flush);
    expect(log().textContent).toContain(text);
  });
  expect(log().textContent).not.toContain("PRIVATE_ERROR");
  expect(log().querySelector("a")?.getAttribute("href")).toBe("/w/messages");
  expect(request).toHaveBeenCalledTimes(1);
});

it("focuses the empty input without filling or sending on a new conversation", async () => {
  request.mockResolvedValueOnce(Response.json({ messages: [] }));
  await show("new");
  await vi.waitFor(async () => {
    await act(flush);
    expect(log().textContent).toContain("和示例同事开始对话");
  });
  await act(async () => log().querySelector("button")!.click());
  const field = host.querySelector("textarea")!;
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe("");
  expect(request).toHaveBeenCalledTimes(1);
});
it("follows a delayed first page, visibility, and reflow, then respects a reader on refresh and resets on switch", async () => {
  let resize = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: () => void) {
        resize = fn;
      }
      observe() {}
      disconnect() {}
    },
  );
  const first = deferred<Response>();
  request.mockReturnValueOnce(first.promise);
  await show("a");
  const el = log();
  let height = 0,
    extent = 3000;
  Object.defineProperties(el, {
    clientHeight: { get: () => height },
    scrollHeight: { get: () => extent },
  });
  first.resolve(Response.json({ messages }));
  await vi.waitFor(async () => {
    await act(flush);
    expect(el.textContent).toContain("合成消息");
  });
  expect(el.scrollTop).toBe(0);
  height = 600;
  await act(async () => resize());
  expect(el.scrollTop).toBe(extent);
  extent = 3450;
  await act(async () => resize());
  expect(el.scrollTop).toBe(extent);
  el.scrollTop = 125;
  await act(async () => {
    el.dispatchEvent(new Event("scroll"));
  });
  await act(async () => {
    root.queryClient.setQueryData(
      ["torchling", "messages", "me", "a"],
      [...messages, { ...messages[0], id: "b" }],
    );
    await flush();
  });
  await act(async () => resize());
  expect(el.scrollTop).toBe(125);
  const second = deferred<Response>();
  request.mockReturnValueOnce(second.promise);
  await show("b");
  expect(log()).not.toBe(el);
  Object.defineProperties(log(), { clientHeight: { value: 600 }, scrollHeight: { value: 2700 } });
  second.resolve(Response.json({ messages }));
  await vi.waitFor(async () => {
    await act(flush);
    expect(log().scrollTop).toBe(2700);
  });
});

const recentKey = ["torchling", "messages", "me", "recent"];
function recent(first: number) {
  return Array.from({ length: 100 }, (_, i) => ({
    ...messages[0]!,
    id: String(first + i),
    body: `消息 ${first + i}`,
  }));
}

// jsdom has no layout. Model different row heights, integer scrolling and a nonzero log origin.
async function openWindow(height = (_id: number) => 104.75) {
  root.queryClient.setQueryData(recentKey, recent(1));
  await show("recent");
  const el = log();
  const list = el.firstElementChild as HTMLElement;
  let scrollTop = 0;
  const extent = () =>
    Array.from(list.children).reduce(
      (sum, row) => sum + height(Number(row.getAttribute("data-message-id"))),
      0,
    );
  Object.defineProperties(el, {
    clientHeight: { value: 500 },
    scrollHeight: { get: extent },
    scrollTop: {
      get: () => scrollTop,
      set: (y: number) => {
        scrollTop = Math.round(Math.max(0, Math.min(y, extent() - 500)));
      },
    },
  });
  const origin = 73;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this === el) return new DOMRect(0, origin, 300, 500);
    if (this.parentElement !== list) return new DOMRect();
    const shift = Number.parseFloat(list.style.translate?.split(" ")[1] ?? "") || 0;
    let top = origin + shift - el.scrollTop;
    for (const row of list.children) {
      if (row === this) break;
      top += height(Number(row.getAttribute("data-message-id")));
    }
    return new DOMRect(0, top, 300, height(Number(this.dataset.messageId)));
  });
  async function read(y: number) {
    await act(async () => {
      el.scrollTop = y;
      el.dispatchEvent(new Event("scroll"));
    });
  }
  async function refresh(rows: ReturnType<typeof recent>) {
    await act(async () => {
      root.queryClient.setQueryData(recentKey, rows);
      await flush();
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(list.lastElementChild?.getAttribute("data-message-id")).toBe(rows.at(-1)?.id);
    });
  }
  function offset(id: number) {
    return list.querySelector(`[data-message-id="${id}"]`)!.getBoundingClientRect().top - origin;
  }
  return { el, read, refresh, offset };
}

it.each([1, 5])(
  "keeps a visible ID at the same subpixel offset when %i messages roll off",
  async (count) => {
    const { el, read, refresh, offset } = await openWindow();
    await read(5043);
    expect(offset(51)).toBe(194.5);
    await refresh(recent(1 + count));
    expect(offset(51)).toBe(194.5);
    await act(async () => el.dispatchEvent(new Event("scroll")));
    await refresh(recent(2 + count));
    expect(offset(51)).toBe(194.5);
    const latest = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "回到最新",
    )!;
    await act(async () => latest.click());
    await refresh(recent(3 + count));
    expect(el.scrollTop).toBe(el.scrollHeight - el.clientHeight);
    expect(host.textContent).not.toContain("回到最新");
  },
);

it("uses the reader's current position when varying heights roll off during a delayed refetch", async () => {
  const { read, offset } = await openWindow((id) => 75.25 + (id % 4) * 23);
  await read(2500);
  const delayed = deferred<Response>();
  request.mockReturnValueOnce(delayed.promise);
  const fetching = root.queryClient.invalidateQueries({ queryKey: recentKey });
  await read(5270);
  const before = offset(51);
  expect(before).toBeGreaterThan(0);
  expect(before).toBeLessThan(500);
  await act(async () => {
    delayed.resolve(Response.json({ messages: recent(6) }));
    await fetching;
    await flush();
  });
  await vi.waitFor(async () => {
    await act(flush);
    expect(log().textContent).toContain("消息 105");
  });
  expect(offset(51)).toBe(before);
});

it("uses a surviving visible row when the first anchor disappears, then falls back to the oldest row", async () => {
  const { el, read, refresh, offset } = await openWindow();
  await read(5043);
  expect(offset(49)).toBeLessThan(0);
  const before = offset(50);
  await refresh(
    recent(1)
      .filter((row) => row.id !== "49")
      .concat(recent(101)[0]!),
  );
  expect(offset(50)).toBe(before);
  await refresh(recent(101));
  expect(el.scrollTop).toBe(0);
  expect(offset(101)).toBe(0);
  expect(host.textContent).toContain("回到最新");
});
