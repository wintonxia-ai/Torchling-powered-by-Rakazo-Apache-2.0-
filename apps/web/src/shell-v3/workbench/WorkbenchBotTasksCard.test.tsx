// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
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

function overview(items: object[], status = 200) {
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
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  vi.unstubAllGlobals();
});

async function renderCard() {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="u">
          <MemoryRouter>
            <WorkbenchBotTasksCard uid="u" spaceId="home" botId="main" ready />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).toContain("整理纪要"));
  });
}

it("reads the unified work overview for the current bot and keeps completion on the workbench", async () => {
  const start = navigationAccess().sessionEpoch;
  await renderCard();
  const called = fetchMock.mock.calls
    .map(([url]) => String(url))
    .find((url) => url.includes("work-overview"));
  expect(called).toContain("spaceId=home");
  expect(called).toContain("botId=main");
  expect(called).toContain("limit=100");
  expect(host.querySelector('[aria-label="完成任务：整理纪要"]')).toBeTruthy();
  expect(host.textContent).toContain("等财务回复");
  expect(host.querySelector('[aria-label="已挂跟进提醒"]')).toBeTruthy();
  expect(host.textContent).toContain("去验收");
  expect(host.querySelector('[aria-label="完成任务：无直结标志"]')).toBeNull();
  expect(host.textContent).not.toContain("新建任务");
  expect(host.querySelector('a[href="/w/tasks/list?spaceId=home"]')?.textContent).toContain(
    "查看全部",
  );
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

it("reports 401 and does not retry the overview request", async () => {
  bindNavigationSession("u", "org");
  fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
    const href = typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    if (href.includes("work-overview")) return overview([], 401);
    return Response.json({ ok: true });
  });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="u">
          <MemoryRouter>
            <WorkbenchBotTasksCard uid="u" spaceId="home" botId="main" ready />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).toContain("在途任务暂时无法读取"));
  });
  const first = fetchMock.mock.calls.filter(([url]) =>
    String(url).includes("work-overview"),
  ).length;
  expect(first).toBeGreaterThan(0);
  await act(async () => undefined);
  expect(
    fetchMock.mock.calls.filter(([url]) => String(url).includes("work-overview")),
  ).toHaveLength(first);
  expect(navigationAccess().blocked).toBe(401);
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
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="u">
          <MemoryRouter>
            <WorkbenchBotTasksCard uid="u" spaceId="home" botId="main" ready />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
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
  await act(async () =>
    host.querySelector<HTMLElement>('[aria-label="完成任务：整理纪要"]')!.click(),
  );
  await act(async () => {
    await vi.waitFor(() => expect(toastError).toHaveBeenCalled());
  });
  expect(toastError).toHaveBeenCalledWith("无法访问，请重新选择空间或任务。");
  expect(navigationAccess().blocked).toBe(403);
});
