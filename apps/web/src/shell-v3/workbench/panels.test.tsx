// @vitest-environment jsdom
import { defaultScheduler, notifyManager } from "@tanstack/react-query";
import { act } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { TasksPage } from "../../pages/torchling/tasks";
import { WorkbenchList } from "./panels";

vi.mock("@rakazo/chat-ui/hooks", () => ({ useNow: () => Date.now() }));
vi.mock("../workspace-context", async () => ({
  usePrivateSpaceLabel: () => ({ id: "home", name: "私人空间" }),
  allMemberBots: (await import("../directory")).allMemberBots,
  useWorkspace: () => ({
    activeSpaceId: "home",
    data: {
      uid: "u1",
      people: [],
      bots: [],
      spaces: [
        { id: "home", name: "私人空间", kind: "private" },
        { id: "o1", name: "我的进化组织", kind: "ai-organization" },
      ],
      publicBots: [
        { id: "all", name: "全员助手", allMembers: true },
        { id: "some", name: "受限助手", recipients: ["u1"] },
        { id: "unknown", name: "范围不明" },
      ],
    },
  }),
}));
function List() {
  const { pathname, search } = useLocation();
  return (
    <>
      <WorkbenchList bots={[]} mobileOpen={false} close={() => {}} />
      <output>
        {pathname}
        {search}
      </output>
    </>
  );
}
let container: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  notifyManager.setScheduler((callback) => callback());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  request.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createQueryRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  container.remove();
  vi.unstubAllGlobals();
  notifyManager.setScheduler(defaultScheduler);
});
async function mount(space: string) {
  request.mockImplementation(async () =>
    Response.json({
      me: { id: "u1" },
      space: { id: space },
      items: [{ id: "w1", title: "核对发布清单", state: "pending_review" }],
    }),
  );
  await act(async () =>
    root.render(
      <MemoryRouter>
        <List />
      </MemoryRouter>,
    ),
  );
}
it("links to authorized work by id without public Bot shortcuts", async () => {
  await mount("home");
  expect(container.textContent?.match(/我的进化组织/g)).toHaveLength(1);
  expect(container.textContent).not.toMatch(/全员助手|受限助手|范围不明/);
  expect(container.querySelector('a[title="核对发布清单"]')?.getAttribute("href")).toBe(
    "/w/tasks?spaceId=home&workId=w1",
  );
  const buttons = [...container.querySelectorAll("button")];
  await act(async () => buttons.find((b) => b.textContent === "待验收")!.click());
  expect(String(request.mock.calls.at(-1)?.[0])).toBe(
    "/api/torchling/work?limit=10&state=pending_review",
  );
});
it("keeps work from another workspace out of the quick links", async () => {
  await mount("other");
  expect(container.textContent).toContain("暂时无法读取任务");
  expect(container.textContent).not.toContain("核对发布清单");
  expect(container.querySelector('a[href*="workId"]')).toBeNull();
});

function shortcut(label: string) {
  return [
    ...container.querySelectorAll<HTMLButtonElement>('[aria-label="任务快捷入口"] button'),
  ].find((b) => b.textContent === label);
}
async function select(label: string) {
  const button = shortcut(label);
  expect(button, `missing shortcut ${label}`).toBeDefined();
  await act(async () => button!.click());
}
function pageRows() {
  return Array.from({ length: 112 }, (_, index) => ({
    id: `w${index + 1}`,
    title: `工作单 ${index + 1}`,
    state: index < 11 ? "open" : "pending_review",
    creator: { id: "u2" },
    reviewer: { id: index === 111 ? "u1" : "u2" },
    currentDeliveryId: index > 10 ? "d" : null,
  }));
}
async function mountPages(items: ReturnType<typeof pageRows>, detail = false) {
  request.mockImplementation(async (path) => {
    const url = new URL(String(path), "http://localhost");
    if (url.pathname === "/api/v1/torchling/documents/references")
      return Response.json({ references: [] });
    const state = url.searchParams.get("state");
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit"));
    const page = items.filter((row) => !state || row.state === state);
    const envelope = { me: { id: "u1", name: "小乔" }, space: { id: "home", name: "私人空间" } };
    if (detail && url.pathname.startsWith("/api/torchling/work/")) {
      const id = url.pathname.split("/").at(-1);
      return Response.json({
        ...envelope,
        permissions: { canSubmit: false, canReview: false, canSetReviewer: false },
        deliveries: [],
        events: [],
        work: {
          ...items.find((item) => item.id === id),
          creator: envelope.me,
          reviewer: envelope.me,
          leadBot: { id: "b1", name: "协作助手" },
          reviewerActive: true,
          objective: "复核纪要",
          criteria: "与会议记录一致",
          scope: "会议记录",
          deliverable: "纪要",
          createdAt: "2026-12-14T06:00:00Z",
          updatedAt: "2026-12-14T07:00:00Z",
          source: id === "w11" ? { threadId: "tlt_1", messageId: "tlm_1" } : null,
        },
      });
    }
    return Response.json({
      ...envelope,
      items: page.slice(offset, offset + limit),
      total: page.length,
      hasMore: offset + limit < page.length,
    });
  });
  await act(async () =>
    root.render(
      <QueryUserProvider value="u1">
        <MemoryRouter initialEntries={["/w/workbench"]}>
          <Routes>
            <Route path="/w/workbench" element={<List />} />
            <Route path="/w/tasks" element={<TasksPage />} />
          </Routes>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
}
it("filters authorized sources before truncation across pages, combines state and resets", async () => {
  const items = pageRows().map((r, i) => ({
    ...r,
    source: i === 10 || i === 111 ? "评审平台" : "文档平台",
  }));
  await mountPages(items);
  await select("评审平台");
  const titles = () =>
    [...container.querySelectorAll("a[title]")].map((a) => a.getAttribute("title"));
  expect(titles()).toEqual(["工作单 11", "工作单 112"]);
  expect(container.querySelector('a[title="工作单 11"]')?.getAttribute("href")).toBe(
    "/w/tasks?spaceId=home&workId=w11",
  );
  await select("待验收");
  expect(titles()).toEqual(["工作单 112"]);
  await select("全部");
  expect(titles()).toEqual(["工作单 12", "工作单 13", "工作单 14"]);
  await select("最近更新");
  expect(titles()).toEqual(["工作单 1", "工作单 2", "工作单 3"]);
  expect(request.mock.calls.every(([input]) => !/[?&](?:source|q)=/.test(String(input)))).toBe(
    true,
  );
});
it("derives source labels dynamically and keeps personal work distinct from status", async () => {
  const items = pageRows().map((r, i) => ({ ...r, sourceLabel: i === 111 ? "同步清单" : null }));
  await mountPages(items);
  await select("待我处理");
  expect(container.querySelector('a[title="工作单 112"]')).toBeTruthy();
  expect(container.querySelector('a[title="工作单 1"]')).toBeNull();
  await select("同步清单");
  expect(container.querySelector('a[title="工作单 112"]')).toBeTruthy();
});
it("checks the authorized detail source on demand when the list has no source metadata", async () => {
  await mountPages(pageRows().slice(0, 11), true);
  expect(request.mock.calls.some(([url]) => String(url).includes("/work/w"))).toBe(false);
  await select("核对群消息来源");
  await select("群消息");
  expect(container.querySelector('a[title="工作单 11"]')).toBeTruthy();
  expect(container.querySelector('a[title="工作单 1"]')).toBeNull();
  expect(container.textContent).not.toMatch(/tlt_1|tlm_1/);
});

it("opens the only matching eleventh work and restores both shortcut choices on return", async () => {
  const items = pageRows()
    .slice(0, 11)
    .map((row, i) => ({ ...row, sourceLabel: i === 10 ? "纪要" : "收件箱" }));
  await mountPages(items, true);
  await select("待处理");
  await select("纪要");
  const before = request.mock.calls.length;
  await act(async () =>
    container.querySelector<HTMLAnchorElement>('a[title="工作单 11"]')!.click(),
  );
  const opened = request.mock.calls
    .slice(before)
    .map(([url]) => String(url))
    .filter((url) => url.startsWith("/api/torchling/work/"));
  expect(opened).toEqual(["/api/torchling/work/w11"]);
  expect(container.textContent).toContain("工作单 11");
  const back = [...container.querySelectorAll("button")].find(
    (b) => b.textContent === "返回工作台",
  );
  await act(async () => back!.click());
  expect(shortcut("待处理")?.getAttribute("aria-pressed")).toBe("true");
  expect(shortcut("纪要")?.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('a[title="工作单 11"]')).toBeTruthy();
  expect(container.querySelector('a[title="工作单 1"]')).toBeNull();
  expect(
    request.mock.calls.every(
      ([, init]) => new Headers(init?.headers).get("x-rakazo-space-id") === "home",
    ),
  ).toBe(true);
});
it("discards every shortcut if a later page belongs to a different account", async () => {
  request
    .mockResolvedValueOnce(
      Response.json({
        me: { id: "u1" },
        space: { id: "home" },
        items: pageRows().slice(0, 10),
        hasMore: true,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        me: { id: "u2" },
        space: { id: "home" },
        items: [{ ...pageRows()[10], sourceLabel: "不可见来源" }],
        hasMore: false,
      }),
    );
  await mountPages(pageRows());
  expect(container.textContent).toContain("暂时无法读取任务");
  expect(container.textContent).not.toMatch(/工作单|不可见来源/);
});
it("does not infer source from a task title or keep links on a denied source read", async () => {
  const items = pageRows().slice(0, 1);
  items[0]!.title = "群消息归档";
  await mountPages(items, true);
  expect(shortcut("群消息")).toBeUndefined();
  request.mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await select("核对群消息来源");
  expect(request).toHaveBeenCalledTimes(2);
  expect(String(request.mock.calls.at(-1)?.[0])).toBe("/api/torchling/work/w1");
  expect(shortcut("群消息")).toBeUndefined();
  expect(container.textContent).toContain("暂时无法读取任务");
  expect(container.textContent).not.toContain("群消息归档");
});
