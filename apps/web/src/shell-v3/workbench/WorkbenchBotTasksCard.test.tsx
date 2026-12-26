// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { bindNavigationSession, navigationAccess } from "../navigation-cache";
import { WorkbenchBotTasksCard } from "./WorkbenchBotTasksCard";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("@rakazo/ui-web", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@rakazo/ui-web")>();
  return { ...actual, toast: { ...actual.toast, error: toastError } };
});
vi.mock("../KeepAliveHost", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../KeepAliveHost")>();
  return { ...actual, useKeepAliveActive: () => true };
});

vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    activeSpaceId: "home",
    data: {
      uid: "u",
      spaces: [{ id: "home", kind: "private", name: "个人" }],
      bots: [
        { id: "main", isMain: true },
        { id: "second", isMain: false },
      ],
    },
  }),
}));

const personal = {
  workId: "quick-1",
  taskNo: "",
  title: "整理纪要",
  spaceId: "home",
  spaceName: "个人",
  leadBot: { id: "main", name: "主助手" },
  executionState: "not_dispatched",
  businessState: "open",
  allowedActions: ["view", "complete"],
  isPersonalLightweight: true,
  statusNote: "等财务回复",
  followupRoutineId: "routine-1",
};
const unbound = {
  ...personal,
  quick: true,
  leadBot: null,
  assignee: { id: "u", name: "本人" },
  reviewer: { id: "u", name: "本人" },
  dueLocalDate: "2026-12-30",
};
const collab = {
  workId: "work-2",
  taskNo: "T-002",
  title: "交付方案",
  spaceId: "home",
  spaceName: "个人",
  leadBot: { id: "main", name: "主助手" },
  executionState: "not_dispatched",
  businessState: "pending_review",
  allowedActions: ["view", "approve", "return"],
  nextAction: "待我验收",
};
const hidden = {
  ...personal,
  workId: "quick-hidden",
  title: "无直结标志",
  allowedActions: ["view", "submit"],
  isPersonalLightweight: false,
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let client: QueryClient;
const fetchMock = vi.fn();

function overview(items: object[], status = 200, overrides: object = {}) {
  if (status !== 200) return new Response("denied", { status });
  return Response.json({
    ok: true,
    scope: "locked",
    lockedSpaceId: "home",
    spaceRevoked: false,
    visibleSpaces: [{ id: "home", name: "个人" }],
    counts: {
      total: items.length,
      open: 1,
      pending_review: 1,
      returned: 0,
      approved: 0,
      mineDeduplicated: items.length,
      incompleteIntents: 0,
    },
    groups: [],
    items,
    nextCursor: null,
    ...overrides,
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  bindNavigationSession("u", "org");
  toastError.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (href.includes("/quick/") && href.includes("/state"))
      return Response.json({ ok: true, workId: "quick-1" });
    if (href.includes("work-overview")) return overview([personal, collab, hidden]);
    return Response.json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  bindNavigationSession(null, null);
  vi.unstubAllGlobals();
});

function Location() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

async function renderCard({
  botId = "main",
  spaceId = "home",
  queryUid = "u",
  ready = true,
  supervision = false,
}: {
  botId?: string;
  spaceId?: string;
  queryUid?: string | null;
  ready?: boolean;
  supervision?: boolean;
} = {}) {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value={queryUid}>
          <MemoryRouter initialEntries={["/w/workbench?thread=current"]}>
            <Location />
            <WorkbenchBotTasksCard
              uid="u"
              spaceId={spaceId}
              botId={botId}
              ready={ready}
              supervision={supervision}
            />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
}

it("reads the unified work overview for the current bot and keeps completion on the workbench", async () => {
  const start = navigationAccess().sessionEpoch;
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("整理纪要"));
  const called = fetchMock.mock.calls
    .map(([url]) => String(url))
    .find((url) => url.includes("work-overview"));
  expect(called).toContain("spaceId=home");
  expect(called).toContain("lockedSpaceId=home");
  expect(called).not.toContain("botId=");
  expect(called).toContain("limit=100");
  expect(host.querySelector('[aria-label="完成任务：整理纪要"]')).toBeTruthy();
  expect(host.textContent).toContain("等财务回复");
  expect(host.querySelector('[aria-label="已挂跟进提醒"]')).toBeTruthy();
  expect(host.textContent).toContain("去验收");
  expect(host.querySelector('[aria-label="完成任务：无直结标志"]')).toBeNull();
  expect(host.textContent).not.toContain("新建任务");
  expect(host.querySelector('a[href="/w/tasks/list?spaceId=home"]')).toBeNull();
  expect(host.querySelector("button[aria-expanded]")?.textContent).toContain("查看全部 3 项");
  await act(async () =>
    host.querySelector<HTMLElement>('[aria-label="完成任务：整理纪要"]')!.click(),
  );
  await act(async () => {
    await vi.waitFor(() =>
      expect(
        fetchMock.mock.calls.some(([url]) => String(url).includes("/quick/quick-1/state")),
      ).toBe(true),
    );
  });
  expect(navigationAccess().sessionEpoch).toBe(start);
});

it.each([401, 403])("reports %i without retrying or rendering task data", async (status) => {
  fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (href.includes("work-overview")) return overview([], status);
    return Response.json({ ok: true });
  });
  await renderCard();
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).toContain("在途任务暂时无法读取"));
  });
  const first = fetchMock.mock.calls.filter(([url]) =>
    String(url).includes("work-overview"),
  ).length;
  expect(first).toBe(1);
  await act(async () => undefined);
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).includes("work-overview")),
  ).toHaveLength(first);
  expect(navigationAccess().blocked).toBe(status);
  expect(host.textContent).not.toContain("查看全部");
});

it("keeps a live task visible when the first eight overview rows are already approved", async () => {
  const approved = Array.from({ length: 8 }, (_, index) => ({
    ...personal,
    workId: `done-${index + 1}`,
    title: `已完成 ${index + 1}`,
    businessState: "approved",
    allowedActions: ["view", "reopen"],
  }));
  const live = {
    ...personal,
    workId: "quick-9",
    title: "第九条在途",
    businessState: "open",
  };
  fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (href.includes("work-overview")) return overview([...approved, live]);
    return Response.json({ ok: true });
  });
  await renderCard();
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).toContain("第九条在途"));
  });
  expect(host.textContent).not.toContain("已完成 1");
  expect(host.textContent).not.toContain("对话中交办的任务会出现在这里");
});

it("toasts complete failures and reports 403 from a lightweight toggle", async () => {
  bindNavigationSession("u", "org-403");
  fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (href.includes("/quick/") && href.includes("/state"))
      return Response.json({ error: "无法访问，请重新选择空间或任务。" }, { status: 403 });
    if (href.includes("work-overview")) return overview([personal, collab, hidden]);
    return Response.json({ ok: true });
  });
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("整理纪要"));
  await act(async () =>
    host.querySelector<HTMLElement>('[aria-label="完成任务：整理纪要"]')!.click(),
  );
  await act(async () => {
    await vi.waitFor(() => expect(toastError).toHaveBeenCalled());
  });
  expect(toastError).toHaveBeenCalledWith("无法访问，请重新选择空间或任务。");
  expect(navigationAccess().blocked).toBe(403);
  expect(host.textContent).not.toContain("整理纪要");
});

it("counts only the signed-in user's unbound personal quick tasks alongside this main bot's work", async () => {
  fetchMock.mockImplementation(async (url: string) => {
    const params = new URL(url, location.origin).searchParams;
    return overview(
      params.has("botId")
        ? [collab]
        : [
            unbound,
            collab,
            { ...unbound, workId: "other", title: "其他助手", leadBot: { id: "second" } },
            { ...unbound, workId: "parked", title: "已搁置", parked: true },
            { ...unbound, workId: "approved", title: "已完成", businessState: "approved" },
            {
              ...unbound,
              workId: "assigned",
              title: "他人负责",
              assignee: { id: "other" },
              allowedActions: ["view"],
            },
            {
              ...unbound,
              workId: "team",
              title: "未绑定协作",
              isPersonalLightweight: false,
              allowedActions: ["view", "submit"],
            },
          ],
    );
  });
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("查看全部 2 项"));
  expect(host.querySelectorAll("li")).toHaveLength(2);
  expect(host.querySelector('[aria-label="完成任务：整理纪要"]')).toBeTruthy();
  expect(host.textContent).toContain("交付方案");
  const expand = host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!;
  await act(() => expand.click());
  expect(host.textContent).toContain("2026-12-30 截止");
  expect(host.querySelector("output")?.textContent).toBe("/w/workbench?thread=current");
});

it("keeps secondary bot reads scoped and clears the main bot's expanded rows immediately", async () => {
  fetchMock
    .mockResolvedValueOnce(overview([unbound]))
    .mockResolvedValueOnce(
      overview([
        unbound,
        { ...personal, workId: "other", title: "其他助手", leadBot: { id: "second" } },
      ]),
    );
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("查看全部 1 项"));
  await act(() => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
  await renderCard({ botId: "second" });
  expect(host.textContent).not.toContain(unbound.title);
  await vi.waitFor(() => expect(host.textContent).toContain("其他助手"));
  expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("botId=second");
  expect(host.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded")).toBe("false");
  expect(host.textContent).toContain("查看全部 1 项");
});

it("counts across cursors, expands all live tasks in place and collapses back to eight", async () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    ...unbound,
    workId: String(i),
    title: `待办 ${i + 1}`,
  }));
  const counts = { total: 101, open: 9, approved: 92 };
  const done = Array.from({ length: 92 }, (_, i) => ({
    ...unbound,
    workId: `done${i}`,
    businessState: "approved",
  }));
  fetchMock
    .mockResolvedValueOnce(
      overview([...done, ...rows.slice(0, 8)], 200, { counts, nextCursor: "next" }),
    )
    .mockResolvedValueOnce(overview(rows.slice(8), 200, { counts }));
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("查看全部 9 项"));
  expect(fetchMock.mock.calls[1]?.[0]).toContain("cursor=next");
  const expand = host.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  expect(host.querySelectorAll("li")).toHaveLength(8);
  expect(host.textContent).not.toContain("待办 9");
  await act(() => expand.click());
  expect(expand.getAttribute("aria-expanded")).toBe("true");
  expect(host.querySelectorAll("li")).toHaveLength(9);
  expect(host.textContent).toContain("待办 9");
  expect(host.querySelector("output")?.textContent).toBe("/w/workbench?thread=current");
  await act(() => expand.click());
  expect(host.querySelectorAll("li")).toHaveLength(8);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each([
  { spaceId: "elsewhere" },
  { botId: "removed" },
  { queryUid: null },
  { queryUid: "other" },
  { ready: false },
  { supervision: true },
])("withholds requests and prior results for an unavailable context %o", async (props) => {
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("整理纪要"));
  fetchMock.mockClear();
  await renderCard(props);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain("整理纪要");
  expect(host.textContent).not.toContain("查看全部");
});

it.each([
  { spaceRevoked: true },
  { visibleSpaces: [] },
  { lockedSpaceId: "other" },
  { items: [{ ...unbound, spaceId: "other" }] },
  { items: [{ ...unbound, allowedActions: [] }] },
])("fails closed on stale or unauthorized overview data %o", async (overrides) => {
  fetchMock.mockResolvedValueOnce(overview([unbound], 200, overrides));
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("在途任务暂时无法读取"));
  expect(host.textContent).not.toContain("整理纪要");
  expect(host.textContent).not.toContain("查看全部");
});

it("refreshes after task changes and drops expanded results when the private space is revoked", async () => {
  fetchMock
    .mockResolvedValueOnce(overview([]))
    .mockResolvedValueOnce(overview([unbound]))
    .mockResolvedValueOnce(overview([unbound], 200, { spaceRevoked: true }));
  await renderCard();
  await vi.waitFor(() => expect(host.textContent).toContain("对话中交办的任务会出现在这里"));
  expect(host.textContent).not.toContain("查看全部");
  await act(async () => {
    client.setQueryData(["torchling", "directory", "u"], { version: 1 });
  });
  await vi.waitFor(() => expect(host.textContent).toContain("查看全部 1 项"));
  await act(() => host.querySelector<HTMLButtonElement>("button[aria-expanded]")!.click());
  expect(host.textContent).toContain("2026-12-30 截止");
  await act(async () => {
    client.setQueryData(["torchling", "directory", "u"], { version: 2 });
  });
  await vi.waitFor(() => expect(host.textContent).toContain("在途任务暂时无法读取"));
  expect(host.textContent).not.toContain(unbound.title);
  expect(host.querySelector("button[aria-expanded]")).toBeNull();
});
