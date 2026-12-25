// @vitest-environment jsdom
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { CalendarSection } from "./CalendarSection";
import type { CalendarEvent } from "./content";
import { dayLabel } from "./model";

const local = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute);
const accountId = "tl34-local-calendar";
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(local(14, 9));
  notifyManager.setScheduler((callback) => callback());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", request);
  request.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  notifyManager.setScheduler(defaultScheduler);
});
async function show(items: CalendarEvent[], tutorial = false, workspace = false) {
  request.mockImplementation(async () =>
    Response.json({
      readOnly: true,
      external: false,
      canSend: false,
      preview: true,
      accountId,
      items,
    }),
  );
  await act(async () =>
    root.render(
      <MemoryRouter>
        <CalendarSection
          heading="日程"
          uid="u"
          spaceId="s"
          account={{
            id: tutorial ? "" : accountId,
            state: tutorial ? "revoked" : "connected",
            displayName: "",
            providerLabel: "",
          }}
          onUnauthorized={vi.fn()}
          contentAvailable={!tutorial}
          preview={!tutorial}
          tutorial={tutorial}
          workSpaces={workspace ? ["s"] : undefined}
        />
      </MemoryRouter>,
    ),
  );
}
async function tab(name: string) {
  const button = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (node) => node.textContent === name,
  )!;
  await act(async () => button.click());
}
function buttons(view: string, day: number, title: string) {
  const date = dayLabel(local(day));
  const section = host.querySelector(
    `[aria-label="${view}视图"] section > button[aria-label="${date}"]`,
  )?.parentElement;
  expect(section).toBeTruthy();
  return [...section!.querySelectorAll("div > button")].filter((b) =>
    b.textContent?.includes(title),
  );
}
function slots(view: string, day: number, title: string) {
  return buttons(view, day, title).map((b) => b.parentElement?.firstElementChild?.textContent);
}
function event(id: string, start: Date, end: Date, allDay?: boolean) {
  return { id, title: id, startsAt: start.toISOString(), endsAt: end.toISOString(), allDay };
}
it.each(["日", "周"])("keeps all-day and timed slots exclusive in %s view", async (view) => {
  const entries = [
    event("全天安排", local(14), local(15), true),
    event("零点", local(14), local(14, 0, 15)),
    event("半点", local(14, 0, 30), local(14, 0, 45), false),
    event("一刻", local(14, 1, 15), local(14, 2), false),
    event("两点前", local(14, 1, 59), local(14, 2, 10)),
    event("两点整", local(14, 2), local(14, 3)),
    event("三点整", local(14, 3), local(14, 5)),
  ];
  await show(entries);
  await tab(view);
  for (const item of entries) {
    const expected = item.allDay
      ? "全天"
      : `${String(new Date(item.startsAt).getHours()).padStart(2, "0")}:00`;
    expect(slots(view, 14, item.title), item.id).toEqual([expected]);
  }
});
it.each([true, false])(
  "renders overnight continuations once per day in week and day views (tutorial=%s)",
  async (tutorial) => {
    const title = tutorial ? "示例跨日交流会" : "跨日交接窗口";
    await show([event(title, local(14, 23, 30), local(15, 0, 30))], tutorial);
    await tab("周");
    expect(slots("周", 14, title)).toEqual(["23:00"]);
    expect(slots("周", 15, title)).toEqual(["00:00"]);
    expect(buttons("周", 15, title)[0]?.textContent).toContain("跨日续段");
    expect(buttons("周", 15, title)[0]?.getAttribute("data-event-id")).toBe(
      tutorial ? "overnight" : title,
    );
    await tab("日");
    expect(slots("日", 14, title)).toEqual(["23:00"]);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[aria-label="下一天"]')!.click(),
    );
    expect(slots("日", 15, title)).toEqual(["00:00"]);
    expect(buttons("日", 15, title)[0]?.textContent).toContain("00:00 至 00:30");
    if (tutorial) expect(request).not.toHaveBeenCalled();
    else
      expect(
        request.mock.calls.every(([url]) =>
          String(url).includes(`/connected/calendar?accountId=${accountId}`),
        ),
      ).toBe(true);
  },
);
it("excludes the midnight end from the following day, including all-day events", async () => {
  await show([
    event("午夜收尾", local(14, 22), local(15)),
    event("整天", local(14), local(15), true),
  ]);
  await tab("周");
  expect(slots("周", 15, "午夜收尾")).toEqual([]);
  expect(slots("周", 15, "整天")).toEqual([]);
  expect(slots("周", 14, "整天")).toEqual(["全天"]);
  expect(slots("周", 14, "午夜收尾")).toEqual(["22:00"]);
  expect(buttons("周", 14, "午夜收尾")[0]?.textContent).toContain("22:00 至 24:00");
});

it("uses half-open local days when a timed event spans multiple midnights", async () => {
  await show([event("夜班", local(14, 23), local(17)), event("休假", local(14), local(16), true)]);
  await tab("周");
  expect(slots("周", 14, "夜班")).toEqual(["23:00"]);
  for (const day of [15, 16]) {
    expect(slots("周", day, "夜班")).toEqual(["00:00"]);
    expect(buttons("周", day, "夜班")[0]?.textContent).toContain("跨日续段 00:00 至 24:00");
  }
  expect(slots("周", 17, "夜班")).toEqual([]);
  expect(slots("周", 15, "休假")).toEqual(["全天"]);
  expect(slots("周", 16, "休假")).toEqual([]);
});

it("shares a single track for each of 24 hours across the axis and seven days, even with a crowded hour", async () => {
  await show(
    Array.from({ length: 6 }, (_, i) => event(`安排${i}`, local(14, 1, 15 + i), local(14, 2))),
  );
  await tab("周");
  const week = host.querySelector<HTMLElement>('[aria-label="周视图"]')!;
  expect(week.style.gridTemplateRows).toBe("auto repeat(25, 4rem)");
  expect(week.children).toHaveLength(8);
  for (const column of week.children) {
    expect(column.classList.contains("grid-rows-subgrid")).toBe(true);
    expect(column.classList.contains("row-span-full")).toBe(true);
    expect(
      [...column.querySelectorAll("[data-hour]")].map((row) =>
        Number(row.getAttribute("data-hour")),
      ),
    ).toEqual(Array.from({ length: 25 }, (_, i) => i - 1));
  }
  const trigger = [...week.querySelectorAll("button")].find((b) => b.textContent === "另有 5 项")!;
  expect(trigger.closest("[data-hour]")?.getAttribute("data-hour")).toBe("1");
  await act(async () => trigger.click());
  expect(document.querySelectorAll("[data-event-id]")).toHaveLength(6);
  await act(async () =>
    document.querySelector<HTMLButtonElement>('[data-event-id="安排5"]')!.click(),
  );
  expect(
    request.mock.calls.some(([url]) => decodeURIComponent(String(url)).includes("安排5")),
  ).toBe(true);
});

it("opens the requested schedule date from the URL", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/schedule?date=2026-12-20"]}>
        <CalendarSection
          heading="日程"
          uid="u"
          spaceId="s"
          account={{
            id: accountId,
            state: "connected",
            displayName: "",
            providerLabel: "",
          }}
          onUnauthorized={vi.fn()}
          contentAvailable
          preview
        />
      </MemoryRouter>,
    ),
  );
  expect(host.querySelector('[aria-label="日视图"]')).toBeTruthy();
  expect(host.textContent).toMatch(/12\/20|2026年12月20日/);
});

it("keeps the selected day scrollable through the last appointment on small screens", async () => {
  await show(
    Array.from({ length: 6 }, (_, i) => event("预约" + i, local(14, 10 + i), local(14, 11 + i))),
  );
  await tab("月");
  const list = host.querySelector('section[aria-label="已选日期"]')!;
  expect(list.querySelectorAll("button")).toHaveLength(6);
  expect(list.textContent).toContain("预约2");
  expect(list.textContent).toContain("预约5");
  expect(list.closest("aside")?.classList.contains("overflow-y-auto")).toBe(true);
});

it("keeps the create dialog and shows a Chinese error when the first save fails", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  const title = dialog.querySelector<HTMLInputElement>("#event-title")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      title,
      "首次日程",
    );
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  request.mockImplementation(async (input, init) => {
    if (String(input).includes("/schedule/events") && init?.method === "POST")
      return Response.json({ ok: false, reason: "SAVE_FAILED" }, { status: 400 });
    return Response.json({ events: [] });
  });
  await act(async () =>
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "创建日程")!.click(),
  );
  await vi.waitFor(() => {
    expect(document.querySelector<HTMLInputElement>("#event-title")?.value).toBe("首次日程");
    expect(document.querySelector('[role="alert"]')?.textContent).toMatch(
      /日程|失败|权限|保存|未完成/,
    );
  });
});

async function fillTitle(value: string) {
  const title = document.querySelector<HTMLInputElement>("#event-title")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, value);
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("sends only one create POST when 创建日程 is clicked three times within 500ms", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  await fillTitle("连点防重");
  let finish: ((value: Response) => void) | undefined;
  request.mockImplementation(async (input, init) => {
    if (String(input).includes("/schedule/events") && init?.method === "POST")
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    return Response.json({ events: [] });
  });
  const create = [...document.querySelectorAll("button")].find(
    (b) => b.textContent === "创建日程",
  )!;
  await act(async () => {
    create.click();
    create.click();
    create.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 500));
  });
  await act(async () => create.click());
  expect(
    request.mock.calls.filter(
      ([input, init]) => String(input).includes("/schedule/events") && init?.method === "POST",
    ),
  ).toHaveLength(1);
  finish?.(
    Response.json({
      ok: true,
      event: {
        id: "lock-1",
        title: "连点防重",
        startAt: local(14, 9).toISOString(),
        endAt: local(14, 10).toISOString(),
        notes: "",
        timeZone: "Asia/Shanghai",
        allDay: false,
        revision: 1,
        own: true,
        seriesId: null,
        occurrenceKey: null,
        meetingId: null,
        response: null,
        reminded: false,
      },
    }),
  );
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
});

it("keeps the create dialog open while the save request is pending", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  await fillTitle("等待落库");
  let finish: ((value: Response) => void) | undefined;
  request.mockImplementation(async (input, init) => {
    if (String(input).includes("/schedule/events") && init?.method === "POST")
      return new Promise<Response>((resolve) => {
        finish = resolve;
      });
    return Response.json({ events: [] });
  });
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === "创建日程")!.click(),
  );
  expect(document.querySelector('[role="dialog"]')).toBeTruthy();
  expect(
    [...document.querySelectorAll("button")].find((b) => b.textContent === "正在创建…")?.disabled,
  ).toBe(true);
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === "正在创建…")!.click(),
  );
  expect(
    request.mock.calls.filter(
      ([input, init]) => String(input).includes("/schedule/events") && init?.method === "POST",
    ),
  ).toHaveLength(1);
  finish?.(
    Response.json({
      ok: true,
      event: {
        id: "pending-1",
        title: "等待落库",
        startAt: local(14, 9).toISOString(),
        endAt: local(14, 10).toISOString(),
        notes: "",
        timeZone: "Asia/Shanghai",
        allDay: false,
        revision: 1,
        own: true,
        seriesId: null,
        occurrenceKey: null,
        meetingId: null,
        response: null,
        reminded: false,
      },
    }),
  );
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
});

it("shows the created event immediately after a successful save", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  await fillTitle("即时回显");
  request.mockImplementation(async (input, init) => {
    if (String(input).includes("/schedule/events") && init?.method === "POST")
      return Response.json({
        ok: true,
        event: {
          id: "e-now",
          title: "即时回显",
          startAt: local(14, 9).toISOString(),
          endAt: local(14, 10).toISOString(),
          notes: "",
          timeZone: "Asia/Shanghai",
          allDay: false,
          revision: 1,
          own: true,
          seriesId: null,
          occurrenceKey: null,
          meetingId: null,
          response: null,
          reminded: false,
        },
      });
    return Response.json({ events: [] });
  });
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === "创建日程")!.click(),
  );
  await vi.waitFor(() => {
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain("即时回显");
  });
});

it("closes the create dialog only after the event is saved", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  const dialog = document.querySelector('[role="dialog"]')!;
  const title = dialog.querySelector<HTMLInputElement>("#event-title")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
      title,
      "已落库",
    );
    title.dispatchEvent(new Event("input", { bubbles: true }));
  });
  request.mockImplementation(async (input, init) => {
    if (String(input).includes("/schedule/events") && init?.method === "POST")
      return Response.json({
        ok: true,
        event: {
          id: "e1",
          title: "已落库",
          startAt: local(14, 9).toISOString(),
          endAt: local(14, 10).toISOString(),
        },
      });
    return Response.json({ events: [] });
  });
  await act(async () =>
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "创建日程")!.click(),
  );
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
});

it("does not close an open create dialog when the calendar account preview arrives", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("新建日程");
  await act(async () =>
    root.render(
      <MemoryRouter>
        <CalendarSection
          heading="日程"
          uid="u"
          spaceId="s"
          account={{
            id: accountId,
            state: "connected",
            displayName: "日历",
            providerLabel: "本机",
          }}
          onUnauthorized={vi.fn()}
          contentAvailable
          preview
          workSpaces={["s"]}
        />
      </MemoryRouter>,
    ),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("新建日程");
});

it("shows a Chinese error for oversized or script schedule titles", async () => {
  await show([], false, true);
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "新建日程")!.click(),
  );
  await fillTitle("a".repeat(201));
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === "创建日程")!.click(),
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("标题不能超过 200 个字符。");
  await fillTitle("<script>alert(1)</script>");
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent === "创建日程")!.click(),
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "标题不能包含脚本标签或尖括号。",
  );
  expect(document.querySelector("#event-title script")).toBeNull();
});
