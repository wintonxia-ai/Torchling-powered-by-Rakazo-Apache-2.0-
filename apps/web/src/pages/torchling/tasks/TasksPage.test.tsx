// @vitest-environment jsdom
import { act } from "react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";

vi.mock("@rakazo/chat-ui/hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@rakazo/chat-ui/hooks")>()),
  useNow: () => Date.now(),
}));

import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { TasksPage } from "./TasksPage";

const request = vi.fn<typeof fetch>();

function okList(items: unknown[] = [], hasMore = false) {
  return Response.json({
    me: { id: "u1", name: "夏总" },
    space: { id: "s1", name: "私人空间" },
    items,
    hasMore,
  });
}

function okDetail(overrides: Record<string, unknown> = {}) {
  return Response.json({
    me: { id: "u1", name: "夏总" },
    space: { id: "s1", name: "私人空间" },
    work: {
      id: "w1",
      title: "整理周风险清单",
      state: "pending_review",
      revision: 3,
      criteriaVersion: 1,
      currentDeliveryId: "d1",
      creator: { id: "u1", name: "夏总" },
      reviewer: { id: "u1", name: "夏总" },
      leadBot: { id: "b1", name: "Torchling 夏总" },
      createdAt: "2026-12-13T09:00:00Z",
      updatedAt: new Date().toISOString(),
      objective: "汇总本周进度风险",
      scope: "本周全部项目",
      deliverable: "风险清单文档",
      criteria: "风险项齐全",
      source: null,
      reviewerActive: true,
    },
    permissions: { canSubmit: false, canSetReviewer: true, canReview: true },
    deliveries: [
      {
        id: "d1",
        batchNo: 1,
        submitter: { id: "b1", name: "进化官" },
        submittedAt: new Date().toISOString(),
        submitterKind: "bot",
        delegatedBy: null,
        summary: "初稿完成",
        version: "v1",
        evidence: "周风险清单 v1",
        criteriaVersion: 1,
        review: null,
      },
    ],
    events: [
      {
        revision: 1,
        action: "create",
        actorKind: "human",
        actor: { id: "u1", name: "夏总" },
        at: "2026-12-13T09:00:00Z",
        deliveryId: null,
        previousReviewer: null,
        reviewer: { id: "u1", name: "夏总" },
      },
    ],
    ...overrides,
  });
}

let container: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

function renderAt(path: string) {
  return act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/torchling/tasks" element={<TasksPage />} />
            <Route path="/w/tasks/list" element={<TasksPage />} />
          </Routes>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  request.mockReset();
  vi.stubGlobal("fetch", (url: RequestInfo | URL, init?: RequestInit) =>
    String(url).startsWith("/api/v1/torchling/documents/references?")
      ? Promise.resolve(Response.json({ references: [] }))
      : request(url, init),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
});

it("does not downgrade ambiguous or empty group identifiers to manual creation", async () => {
  request.mockResolvedValue(
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await renderAt("/torchling/tasks?mode=create&threadId=&messageId=");
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
  expect(container.textContent).not.toContain("创建任务");
});

it("reloads candidates when navigating between messages and clears the old space header", async () => {
  request.mockImplementation(async () =>
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <MemoryRouter
          initialEntries={["/torchling/tasks?mode=create&spaceId=s1&threadId=t&messageId=m1"]}
        >
          <Routes>
            <Route path="/torchling/tasks" element={<TasksPage />} />
            <Route path="/w/tasks/list" element={<TasksPage />} />
          </Routes>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
  expect(container.textContent).not.toContain("任务标题");
});

it("shows the list when no workId is set", async () => {
  request.mockResolvedValueOnce(okList([]));
  await renderAt("/torchling/tasks");
  expect(container.textContent).toContain("任务");
  expect(container.textContent).not.toContain("创建任务");
  expect(container.textContent).toContain("暂无任务。");
  expect(container.querySelector('a[href^="/w/tasks/workflows"]')).toBeNull();
});

it("opens the detail view when workId is set", async () => {
  request.mockResolvedValueOnce(okDetail());
  await renderAt("/torchling/tasks?workId=w1");
  expect(container.textContent).toContain("整理周风险清单");
  expect(container.textContent).toContain("验收");
  expect(container.textContent).toContain("待验收");
});

it("opens the create form in create mode", async () => {
  request.mockResolvedValue(
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await renderAt("/torchling/tasks?mode=create");
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
  expect(container.textContent).not.toContain("任务标题");
  expect(container.textContent).not.toContain("创建任务");
});

it("shows a conflict banner and refresh action after a 409", async () => {
  request
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  await renderAt("/torchling/tasks?workId=w1");
  const buttons = Array.from(container.querySelectorAll("button"));
  const approve = buttons.find((b) => b.textContent === "验收通过");
  expect(approve).toBeDefined();
  await act(async () => {
    approve!.click();
  });
  expect(container.textContent).toContain("数据已变化");
  expect(container.textContent).toContain("刷新");
});

it("renders the list with items from the API", async () => {
  request.mockResolvedValueOnce(
    okList([
      {
        id: "w1",
        title: "整理周风险清单",
        state: "open",
        revision: 1,
        criteriaVersion: 1,
        currentDeliveryId: null,
        creator: { id: "u1", name: "夏总" },
        reviewer: { id: "u1", name: "夏总" },
        leadBot: { id: "b1", name: "Torchling 夏总" },
        createdAt: "2026-12-13T09:00:00Z",
        updatedAt: new Date().toISOString(),
      },
    ]),
  );
  await renderAt("/torchling/tasks");
  expect(container.textContent).toContain("整理周风险清单");
  expect(container.textContent).toContain("进行中");
  expect(container.textContent).toContain("Torchling 夏总");
});

it("keeps an explicitly selected workspace ahead of stale URL parameters", async () => {
  const { setActiveSpaceId } = await import("./api");
  setActiveSpaceId("space-abc");
  try {
    request.mockResolvedValueOnce(okList([]));
    await renderAt("/torchling/tasks?spaceId=old&space=older");
    expect(request).toHaveBeenCalledWith(
      "/api/torchling/work?limit=50&offset=0",
      expect.objectContaining({
        credentials: "include",
        headers: expect.objectContaining({ "x-rakazo-space-id": "space-abc" }),
      }),
    );
  } finally {
    setActiveSpaceId(null);
  }
});

it("retries once on network error then succeeds", async () => {
  request.mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(okList([]));
  await renderAt("/torchling/tasks");
  expect(request).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("暂无任务。");
});

it("shows network error after retry also fails", async () => {
  request.mockRejectedValue(new TypeError("fetch failed"));
  await renderAt("/torchling/tasks");
  expect(request).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("网络连接失败");
});

it("blocks create when only threadId is provided", async () => {
  request.mockResolvedValue(
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await renderAt("/torchling/tasks?mode=create&threadId=t1");
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
  expect(container.textContent).not.toContain("创建任务");
});

it("blocks create when only messageId is provided", async () => {
  request.mockResolvedValue(
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await renderAt("/torchling/tasks?mode=create&messageId=m1");
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
});

it("passes paired threadId and messageId to options", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      me: { id: "u1", name: "夏总" },
      space: { id: "s1", name: "私人空间" },
      bots: [{ id: "b1", name: "Torchling 夏总" }],
      reviewers: [{ id: "u1", name: "夏总" }],
      defaultBotId: "b1",
      linkedWorkId: null,
    }),
  );
  request.mockResolvedValue(
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await renderAt("/torchling/tasks?mode=create&threadId=t1&messageId=m1");
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
  expect(container.textContent).not.toContain("群消息转任务");
});

it("opens linked work from group source URL", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      me: { id: "u1", name: "夏总" },
      space: { id: "s1", name: "私人空间" },
      bots: [{ id: "b1", name: "Torchling 夏总" }],
      reviewers: [{ id: "u1", name: "夏总" }],
      defaultBotId: "b1",
      linkedWorkId: "w-linked",
    }),
  );
  request.mockResolvedValue(
    Response.json({
      ok: true,
      visibleSpaces: [],
      items: [],
      needsMe: [],
      groups: [],
      counts: { total: 0 },
    }),
  );
  await renderAt("/torchling/tasks?mode=create&threadId=t1&messageId=m1");
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
  expect(container.textContent).not.toContain("打开已有工作单");
});

it("matches task context columns to supplied metadata and the authorized list space", async () => {
  request.mockResolvedValueOnce(
    okList([
      {
        id: "w1",
        title: "任务甲",
        creator: { name: "创建者" },
        reviewer: { name: "验收者" },
        leadBot: { name: "主助手" },
        sourceLabel: "群消息",
        cooperatingBots: "审核助手",
        workflowName: "审核流程",
        state: "open",
        updatedAt: new Date().toISOString(),
      },
    ]),
  );
  await renderAt("/torchling/tasks");
  const columns = Array.from(container.querySelectorAll("thead th"), (cell) => cell.textContent);
  const values = Array.from(container.querySelectorAll("tbody td"), (cell) => cell.textContent);
  expect(columns.slice(1, 5)).toEqual(["来源", "所在空间", "配合 Bot", "工作流"]);
  expect(values.slice(1, 5)).toEqual(["群消息", "私人空间", "审核助手", "审核流程"]);
});

it("pins group conversion to the active shell space while retaining both message identifiers", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      me: { id: "u1" },
      space: { id: "bound" },
      bots: [],
      reviewers: [],
      linkedWorkId: null,
    }),
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <SpaceRpcProvider spaceId="bound">
          <MemoryRouter
            initialEntries={[
              "/w/tasks/list?spaceId=old&mode=create&threadId=tlt_1&messageId=tlm_1",
            ]}
          >
            <Routes>
              <Route path="/w/tasks/list" element={<TasksPage />} />
            </Routes>
          </MemoryRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  expect(container.textContent).toContain("请在工作台对话中直接交办任务");
});

it("links back to the authorized group in the shell and reloads only once after a decision", async () => {
  const data = await okDetail().json();
  data.work.source = { threadId: "tlt_1", messageId: "tlm_1" };
  data.work.sourceGroupId = "g1";
  request
    .mockResolvedValueOnce(Response.json(data))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(okDetail());
  await renderAt("/torchling/tasks?workId=w1");
  expect(container.querySelector("a")?.getAttribute("href")).toBe(
    "/w/messages?spaceId=s1&group=g1&messageId=tlm_1",
  );
  const approve = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "验收通过",
  )!;
  await act(async () => approve.click());
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/torchling/work/w1",
    "/api/torchling/work/w1/review",
    "/api/torchling/work/w1",
  ]);
});

it("applies keyword and state before pagination and uses the authorized counts", async () => {
  const original = (await okDetail().json()).work;
  const work = {
    ...original,
    id: "w51",
    summary: "风险复盘",
    projectName: "改进计划",
    assignee: { ...original.leadBot, kind: "bot" },
    state: "pending_review",
  };
  const page = (items: unknown[], total: number) =>
    Response.json({
      items,
      total,
      me: { id: "u1" },
      space: { id: "s1", name: "项目" },
      hasMore: items.length < total,
      counts:
        total === 1
          ? { open: 0, pending_review: 1, returned: 0, approved: 0 }
          : { open: 2, pending_review: 1, returned: 3, approved: total - 6 },
    });
  request
    .mockResolvedValueOnce(
      page(
        Array.from({ length: 50 }, (_, i) => ({ ...original, id: `w${i}`, title: `其他${i}` })),
        51,
      ),
    )
    .mockResolvedValueOnce(page([work], 1))
    .mockResolvedValueOnce(page([work], 1));
  await renderAt("/torchling/tasks?spaceId=s1");
  const card = (label: string) =>
    [...container.querySelectorAll<HTMLButtonElement>('[aria-label="任务状态概览"] button')].find(
      (b) => b.textContent?.startsWith(label),
    );
  expect(card("全部")?.textContent).toBe("全部51");
  const input = container.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "风险");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.form!.requestSubmit());
  expect(decodeURIComponent(String(request.mock.calls.at(-1)?.[0]))).toContain("offset=0&q=风险");
  expect(container.textContent).toContain(work.title);
  for (const label of [
    work.summary,
    work.projectName,
    work.creator.name,
    work.leadBot.name,
    work.assignee.name,
    work.reviewer.name,
  ])
    expect(container.textContent).toContain(label);
  expect(card("全部")?.textContent).toBe("全部1");
  await act(async () => card("待验收")!.click());
  expect(decodeURIComponent(String(request.mock.calls.at(-1)?.[0]))).toContain(
    "q=风险&state=pending_review",
  );
  expect(card("待验收")?.getAttribute("aria-pressed")).toBe("true");
  expect(container.textContent).not.toContain("未提供");
});

function control(name: string) {
  return [...container.querySelectorAll("button")].find((b) => b.textContent === name);
}
async function clickControl(name: string) {
  const button = control(name);
  expect(button, name).toBeDefined();
  await act(async () => button!.click());
}
async function listFixture() {
  const data = await okDetail().json();
  const rows = Array.from({ length: 51 }, (_, i) => ({
    ...data.work,
    id: `w${i + 1}`,
    title: `月报记录 ${i + 1}`,
  }));
  const loads: URLSearchParams[] = [];
  request.mockImplementation(async (input, options) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname.endsWith("/review")) {
      rows[50] = { ...rows[50], state: "approved", title: "月报更新 51" };
      return Response.json({});
    }
    if (url.pathname.endsWith("/w51/execution"))
      return Response.json({
        workId: "w51",
        revision: rows[50].revision,
        grants: [],
        receipts: [],
      });
    if (url.pathname.endsWith("/w51")) return Response.json({ ...data, work: rows[50] });
    const space = new Headers(options?.headers).get("x-rakazo-space-id") ?? "s1";
    const params = url.searchParams;
    loads.push(params);
    const start = Number(params.get("offset")),
      limit = Number(params.get("limit"));
    const state = params.get("state"),
      query = params.get("q");
    const filtered =
      space !== "s1"
        ? []
        : rows.filter(
            (row) => (!query || row.title.includes(query)) && (!state || row.state === state),
          );
    return Response.json({
      me: data.me,
      space: { id: space, name: space },
      total: filtered.length,
      hasMore: filtered.length > start + limit,
      items: filtered.slice(start, start + limit),
      counts: { open: 0, pending_review: filtered.length, returned: 0, approved: 0 },
    });
  });
  return { rows, loads };
}
async function searchList(value: string) {
  const input = container.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.form!.requestSubmit());
}
it.each(["view", "filter", "review"] as const)(
  "restores a fresh second page after detail (%s) and locates the original work",
  async (mode) => {
    const { loads } = await listFixture();
    await renderAt("/torchling/tasks?spaceId=s1");
    if (mode === "filter") {
      await searchList("月报");
      await act(async () =>
        container
          .querySelector<HTMLButtonElement>('[aria-label="任务状态概览"] button:nth-child(3)')!
          .click(),
      );
    }
    await clickControl("加载更多");
    await clickControl("月报记录 51");
    if (mode === "review") await clickControl("验收通过");
    await clickControl("返回任务列表");
    const label = mode === "review" ? "月报更新 51" : "月报记录 51";
    expect(control(label)).toBeTruthy();
    expect(document.activeElement?.textContent).toBe(label);
    expect(loads.slice(-2).map((p) => p.get("offset"))).toEqual(["0", "50"]);
    expect(loads.every((p) => p.get("limit") === "50")).toBe(true);
    if (mode === "filter") {
      expect(
        loads.slice(-2).every((p) => p.get("q") === "月报" && p.get("state") === "pending_review"),
      ).toBe(true);
      expect(container.querySelector<HTMLInputElement>('[aria-label="搜索任务"]')?.value).toBe(
        "月报",
      );
    }
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(control(label)).toBeTruthy();
    await searchList("只读");
    expect(loads.at(-1)?.get("offset")).toBe("0");
    expect(control(label)).toBeUndefined();
  },
);
it("does not restore an unauthorized row when access changes during detail", async () => {
  const { rows } = await listFixture();
  await renderAt("/torchling/tasks?spaceId=s1");
  await clickControl("加载更多");
  await clickControl("月报记录 51");
  rows.pop();
  await clickControl("返回任务列表");
  expect(control("月报记录 51")).toBeUndefined();
  expect(container.textContent).toContain("原任务已不在当前结果中");
  expect(control("加载更多")).toBeUndefined();
});
it("resets the search and page depth when switching task spaces", async () => {
  const { loads } = await listFixture();
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <MemoryRouter initialEntries={["/torchling/tasks?spaceId=s1"]}>
          <Link to="?spaceId=s2">另一个空间</Link>
          <TasksPage />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await searchList("月报");
  await clickControl("加载更多");
  await act(async () => container.querySelector("a")!.click());
  expect(loads.at(-1)?.get("q")).toBeNull();
  expect(loads.at(-1)?.get("offset")).toBe("0");
  expect(control("月报记录 51")).toBeUndefined();
});

it("follows a still visible row beyond the restored pages after reordering", async () => {
  const { rows, loads } = await listFixture();
  await renderAt("/torchling/tasks?spaceId=s1");
  await clickControl("加载更多");
  await clickControl("月报记录 51");
  rows.unshift(
    ...Array.from({ length: 51 }, (_, i) => ({ ...rows[0], id: `added${i}`, title: `新增 ${i}` })),
  );
  await clickControl("返回任务列表");
  expect(loads.slice(-3).map((p) => p.get("offset"))).toEqual(["0", "50", "100"]);
  expect(document.activeElement?.textContent).toBe("月报记录 51");
  expect(container.querySelectorAll("tbody tr")).toHaveLength(102);
});
it("discards the first page too if restoring the second page is forbidden", async () => {
  const { rows } = await listFixture();
  await renderAt("/torchling/tasks?spaceId=s1");
  await clickControl("加载更多");
  await clickControl("月报记录 51");
  request
    .mockResolvedValueOnce(okList(rows.slice(0, 50), true))
    .mockResolvedValueOnce(Response.json({ error: "无权读取" }, { status: 403 }));
  await clickControl("返回任务列表");
  expect(container.textContent).toContain("无权读取");
  expect(control("月报记录 51")).toBeUndefined();
  expect(control("月报记录 1")).toBeUndefined();
});

it("sorts loaded titles numerically and sends collaboration and update filters to the API", async () => {
  const { work } = await okDetail().json();
  request.mockImplementation(async () =>
    okList([
      { ...work, title: "报告10" },
      { ...work, id: "w2", title: "报告2" },
    ]),
  );
  await renderAt("/torchling/tasks");
  const sort = async (label: string) =>
    act(async () => {
      Array.from(container.querySelectorAll("th button"))
        .find((x) => x.textContent?.startsWith(label))
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  await sort("任务目标");
  expect(container.querySelector("tbody button")?.textContent).toBe("报告2");
  await act(async () => control("多人协作")?.click());
  await sort("更新");
  const last = request.mock.calls.at(-1)?.[0];
  expect(last).toContain("collaboration=joint");
  expect(last).toContain("updated=asc");
});
