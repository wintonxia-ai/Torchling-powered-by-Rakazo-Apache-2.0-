// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import type { Directory } from "../../../shell-v3/directory";
import { bindNavigationSession, navigationAccess } from "../../../shell-v3/navigation-cache";
import { Goals } from "../goals";
import { AiMeetingCenter } from "../meetings/AiMeetingCenter";
import { QuickDetail } from "./QuickForm";
import { TasksPage } from "./TasksPage";

vi.mock("../../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    activeSpaceId: "home",
    data: {
      uid: "me",
      publicBots: [],
      spaces: [
        { id: "home", name: "个人空间", kind: "private" },
        { id: "team", name: "项目空间", kind: "project" },
      ],
    },
  }),
  useWorkspaceOptional: () => ({
    activeSpaceId: "home",
    data: {
      uid: "me",
      publicBots: [],
      spaces: [
        { id: "home", name: "个人空间", kind: "private" },
        { id: "team", name: "项目空间", kind: "project" },
      ],
    },
  }),
}));
vi.mock("../../../components/doc-host/DocumentReferencesDrawer", () => ({
  TargetDocuments: () => null,
}));
vi.mock("../goals/wave5/GoalCriteriaPanel", () => ({
  GoalCriteriaPanel: () => null,
}));
vi.mock("../../../stage-a/live/transport", () => ({
  useLiveRefresh: () => undefined,
}));
vi.mock("../../../shell-v3/KeepAliveHost", () => ({
  useKeepAliveActive: () => slotActive,
}));
vi.mock("../../../components/account/ConfirmIdentityDialog", async () => {
  const { useEffect } = await import("react");
  return {
    ConfirmIdentityDialog: ({
      open,
      onDone,
    }: {
      open: boolean;
      onDone: (confirmed: boolean) => void;
    }) => {
      useEffect(() => {
        if (open) onDone(true);
      }, [open, onDone]);
      return null;
    },
  };
});

let slotActive = true;
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

const spaces = [
  { id: "home", name: "个人空间", kind: "private" },
  { id: "team", name: "项目空间", kind: "project" },
];

function overview(items: unknown[]) {
  return Response.json({
    ok: true,
    scope: "allVisible",
    lockedSpaceId: null,
    spaceRevoked: false,
    visibleSpaces: spaces,
    needsMe: [],
    groups: spaces.map((space) => ({ spaceId: space.id, spaceName: space.name, count: 1 })),
    counts: {
      total: items.length,
      open: items.length,
      pending_review: 0,
      returned: 0,
      approved: 0,
      mineDeduplicated: items.length,
      incompleteIntents: 0,
      openDecisions: 0,
      myOpenDecisions: 0,
    },
    items,
    nextCursor: null,
  });
}

function personalTask() {
  return {
    workId: "quick-1",
    spaceId: "home",
    spaceName: "个人空间",
    title: "个人轻量任务",
    taskNo: "",
    quick: true,
    businessState: "open",
    executionState: "not_dispatched",
    leadBot: null,
    allowedActions: ["view", "delete"],
    isPersonalLightweight: true,
    statusNote: "等待材料",
    followupRoutineId: "routine-1",
    assignee: { id: "me", name: "我" },
    reviewer: { id: "me", name: "我" },
  };
}

function collabTask() {
  return {
    workId: "quick-2",
    spaceId: "team",
    spaceName: "项目空间",
    title: "多人协作任务",
    taskNo: "T-002",
    quick: true,
    businessState: "open",
    executionState: "not_dispatched",
    leadBot: null,
    allowedActions: ["view"],
    isPersonalLightweight: false,
    assignee: { id: "other", name: "同事" },
    reviewer: { id: "me", name: "我" },
    needsMe: true,
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  slotActive = true;
  request.mockReset();
  vi.stubGlobal("fetch", request);
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(node: ReactNode, path: string) {
  await act(async () =>
    root.render(
      <QueryUserProvider value="me">
        <SpaceRpcProvider spaceId="home">
          <MemoryRouter key={path} initialEntries={[path]}>
            {node}
          </MemoryRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
}

it("fetches the current task list before any KeepAlive slot activates", async () => {
  slotActive = false;
  request.mockImplementation(async (input) =>
    String(input).includes("work-overview")
      ? overview([personalTask()])
      : Response.json({ ok: true, items: [], nextCursor: null }),
  );
  await mount(<TasksPage />, "/w/tasks/list");
  expect(
    request.mock.calls.filter(([url]) => String(url) === "/api/torchling/work-overview?limit=50"),
  ).toHaveLength(1);
  await vi.waitFor(() => expect(host.textContent).toContain("个人轻量任务"));
  expect(host.textContent).not.toContain("正在加载任务");
});
it("unifies the three task tabs with shared shell, stats and space capsules", async () => {
  request.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("work-overview")) return overview([personalTask(), collabTask()]);
    if (url.includes("work-decisions") || url.includes("decisions"))
      return Response.json({ ok: true, items: [], nextCursor: null });
    if (url.includes("/goals/overview"))
      return Response.json({
        uid: "me",
        visibleSpaces: spaces,
        counts: { total: 1, active: 1, paused: 0, achieved: 0 },
        goals: [
          {
            id: "g1",
            title: "统一目标",
            status: "active",
            botId: "bot",
            total: 0,
            completed: 0,
            spaceId: "home",
            spaceName: "个人空间",
            isOwner: true,
            canEdit: true,
          },
        ],
      });
    if (url.includes("ai-meetings"))
      return Response.json({
        ok: true,
        items: [],
        counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 },
        nextCursor: null,
      });
    return Response.json({ ok: true, items: [] });
  });

  await mount(
    <TasksPage
      directory={
        {
          uid: "me",
          admin: false,
          people: [],
          publicBots: [],
          bots: [],
          spaces,
        } as Directory
      }
    />,
    "/w/tasks/list",
  );
  await vi.waitFor(() => expect(host.textContent).toContain("任务中心"));
  expect(host.querySelector("main")?.className).toContain("max-w-[1520px]");
  expect(host.querySelector('[aria-label="任务状态概览"]')?.className).toContain("bg-muted/50");
  expect(host.textContent).toContain("全部可见空间");
  expect(host.textContent).toContain("个人空间");
  expect(host.textContent).toContain("前往对话交办 / 规划");
  expect(host.textContent).not.toContain("创建任务");
  expect(host.textContent).not.toContain("快速补建");

  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toContain("目标管理"));
  expect(host.querySelector("main")?.className).toContain("max-w-[1520px]");
  expect(host.querySelector('[aria-label="目标状态概览"]')?.className).toContain("bg-muted/50");
  expect(host.textContent).toContain("前往对话共创目标");
  expect(host.textContent).not.toContain("快速补建");

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="me">
          <MemoryRouter>
            <AiMeetingCenter uid="me" space="home" />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("决议与评审"));
  expect(
    host.querySelector("main main")?.className ?? host.querySelector("main")?.className,
  ).toContain("max-w-[1520px]");
  expect(host.querySelector('[aria-label="决议状态概览"]')?.className).toContain("bg-muted/50");
  expect(host.textContent).toContain("发起圆桌 / 评审");
  expect(host.textContent).toContain("全部可见空间");
});

it("lets personal lightweight tasks complete in one click and keeps collaborative review", async () => {
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("work-overview")) return overview([personalTask(), collabTask()]);
    if (url.includes("/quick/quick-1/state") && init?.method === "POST")
      return Response.json({ ok: true, workId: "quick-1" });
    return Response.json({ ok: true, items: [], nextCursor: null });
  });
  await mount(<TasksPage />, "/w/tasks/list");
  await vi.waitFor(() => expect(host.textContent).toContain("个人轻量任务"));
  expect(host.textContent).toContain("等待材料");
  const checkbox = host.querySelector('[aria-label="完成任务：个人轻量任务"]')!;
  expect(checkbox.parentElement?.className).toContain("flex items-start gap-2.5");
  expect(checkbox.parentElement?.querySelector("button")?.textContent).toBe("个人轻量任务");
  expect(host.querySelector('[aria-label="完成任务：多人协作任务"]')).toBeNull();
  expect(host.textContent).toContain("多人协作任务");
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[aria-label="完成任务：个人轻量任务"]')!.click();
  });
  await vi.waitFor(() =>
    expect(
      request.mock.calls.some((call) => String(call[0]).includes("/quick/quick-1/state")),
    ).toBe(true),
  );
});

it("converts a closed meeting decision once and disables repeat clicks", async () => {
  let writes = 0;
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.includes("/quick") && init?.method === "POST") {
      writes += 1;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return Response.json({ ok: true, workId: "new-task" });
    }
    if (url.includes("ai-meetings"))
      return Response.json({
        ok: true,
        items: [
          {
            meeting_id: "m1",
            space_id: "home",
            title: "评审会",
            template_kind: "expert_panel",
            status: "closed",
            current_round: 1,
            max_rounds: 1,
            host_user_id: "me",
            decision_owner_user_id: "me",
            version_stale: false,
            minutes_jsonb: { summary: "通过方案" },
            decisions: [
              {
                meeting_decision_id: "d1",
                summary: "通过方案",
                status: "approved",
                meeting_id: "m1",
                decision_no: 1,
                work_decision_id: null,
                dissent_jsonb: [],
                doc_version_locked: null,
                supersedes_decision_id: null,
              },
            ],
          },
        ],
        counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 },
        nextCursor: null,
      });
    return Response.json({ ok: true });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="me">
          <MemoryRouter initialEntries={["/w/tasks/meetings?tab=decisions"]}>
            <AiMeetingCenter uid="me" space="home" />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("决议转任务"));
  const button = [...host.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("决议转任务"),
  )!;
  await act(async () => {
    button.click();
    button.click();
  });
  await vi.waitFor(() => expect(writes).toBe(1));
  expect(host.textContent).not.toContain("创建任务");
});

it("clears cross-space goal cache after a 401 and reports access loss", async () => {
  request.mockImplementation(async (input) => {
    if (String(input).includes("/goals/overview")) return new Response(null, { status: 401 });
    return Response.json({ error: "no" }, { status: 404 });
  });
  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toMatch(/登录已过期|无法读取目标|重试/));
  expect(host.textContent).not.toContain("统一目标");
});

function quickDetailItem(extra: Record<string, unknown> = {}) {
  return {
    quick: true,
    workId: "quick-1",
    spaceId: "home",
    spaceName: "个人空间",
    title: "个人轻量任务",
    taskNo: "",
    businessState: "open",
    executionState: "not_dispatched",
    leadBot: null,
    creator: { id: "me", name: "我" },
    assignee: { id: "me", name: "我" },
    reviewer: { id: "me", name: "我" },
    needsMe: true,
    dueAt: "2026-12-30T10:00:00.000Z",
    dueLocalDate: "2026-12-30",
    dueSpaceTz: "Asia/Shanghai",
    openDecisionCount: 0,
    pendingDecision: null,
    currentAttemptNo: null,
    stepProgress: { done: 0, total: null },
    blockedReason: null,
    nextAction: "待我完成",
    allowedActions: ["view", "submit", "delete"],
    dynamicCard: null,
    goalRef: null,
    parentRef: null,
    sourceKind: "manual",
    collabMechanism: "single",
    externalSource: null,
    aiWorkId: null,
    decisionId: null,
    specification: { objective: "", scope: "", deliverable: "", criteria: "" },
    ...extra,
  };
}

it("falls back to submit review when personal lightweight flags are absent", async () => {
  request.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("work-overview"))
      return overview([
        {
          ...personalTask(),
          isPersonalLightweight: undefined,
          allowedActions: ["view", "submit", "delete"],
        },
      ]);
    if (url.includes("/quick/quick-1"))
      return Response.json({
        ok: true,
        item: quickDetailItem(),
      });
    return Response.json({ ok: true, items: [], nextCursor: null });
  });
  await mount(<TasksPage />, "/w/tasks/list");
  await vi.waitFor(() => expect(host.textContent).toContain("个人轻量任务"));
  expect(host.querySelector('[aria-label="完成任务：个人轻量任务"]')).toBeNull();
  await mount(
    <QuickDetail spaceId="home" id="quick-1" />,
    "/w/tasks/list?spaceId=home&quick=quick-1",
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("提交验收"));
  expect(document.body.textContent).not.toContain("完成任务");
});

it("enables one-click complete when the backend declares complete", async () => {
  request.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("work-overview"))
      return overview([
        {
          ...personalTask(),
          isPersonalLightweight: undefined,
          allowedActions: ["view", "complete"],
        },
      ]);
    if (url.includes("/quick/quick-1"))
      return Response.json({
        ok: true,
        item: quickDetailItem({
          isPersonalLightweight: undefined,
          allowedActions: ["view", "complete"],
        }),
      });
    return Response.json({ ok: true, items: [], nextCursor: null });
  });
  await mount(<TasksPage />, "/w/tasks/list");
  await vi.waitFor(() =>
    expect(host.querySelector('[aria-label="完成任务：个人轻量任务"]')).toBeTruthy(),
  );
  await mount(
    <QuickDetail spaceId="home" id="quick-1" />,
    "/w/tasks/list?spaceId=home&quick=quick-1",
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("完成任务"));
  expect(document.body.textContent).not.toContain("提交验收");
});

function reviewMeeting(spaceId: string, title: string) {
  return {
    meeting_id: spaceId === "team" ? "m-team" : "m-home",
    space_id: spaceId,
    title,
    template_kind: "expert_panel",
    status: "closed",
    current_round: 1,
    max_rounds: 1,
    host_user_id: "me",
    decision_owner_user_id: "me",
    version_stale: false,
    minutes_jsonb: { summary: "通过方案" },
    decisions: [
      {
        meeting_decision_id: "d-team",
        summary: "通过方案",
        status: "pending_approval",
        meeting_id: spaceId === "team" ? "m-team" : "m-home",
        decision_no: 1,
        work_decision_id: "wd-team",
        dissent_jsonb: [],
        doc_version_locked: null,
        supersedes_decision_id: null,
      },
    ],
  };
}

it("opens cross-space meetings with spaceId and loads Ledger from the meeting space", async () => {
  const decisionCalls: string[] = [];
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    const space = new Headers(init?.headers).get("x-rakazo-space-id");
    if (url.includes("/ai-meetings/m-team")) {
      expect(space).toBe("team");
      return Response.json({
        ok: true,
        meeting: reviewMeeting("team", "项目评审会"),
        decisions: reviewMeeting("team", "项目评审会").decisions,
        participants: [],
      });
    }
    if (url.includes("ai-meetings"))
      return Response.json({
        ok: true,
        items: space === null ? [reviewMeeting("team", "项目评审会")] : [],
        counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 1 },
        nextCursor: null,
      });
    if (url.includes("work-decisions")) {
      decisionCalls.push(`${space}:${url}`);
      return Response.json({ ok: true, items: [], nextCursor: null });
    }
    return Response.json({ ok: true, items: [] });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="me">
          <MemoryRouter initialEntries={["/w/tasks/meetings?tab=decisions"]}>
            <AiMeetingCenter uid="me" space="home" />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("项目评审会"));
  const link = [...host.querySelectorAll("a")].find((node) =>
    node.textContent?.includes("项目评审会"),
  );
  expect(link?.getAttribute("href")).toContain("spaceId=team");
  const decide = [...host.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("需要我决策"),
  )!;
  await act(async () => {
    decide.click();
  });
  await vi.waitFor(() =>
    expect(
      decisionCalls.some((call) => call.includes("team") && call.includes("spaceId=team")),
    ).toBe(true),
  );
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="me">
          <MemoryRouter
            key="/w/tasks/meetings/m-team?spaceId=team"
            initialEntries={["/w/tasks/meetings/m-team?spaceId=team"]}
          >
            <AiMeetingCenter uid="me" space="home" />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() =>
    expect(request.mock.calls.some((call) => String(call[0]).includes("/ai-meetings/m-team"))).toBe(
      true,
    ),
  );
});

it.each([false, true])(
  "loads available live history when one space is forbidden: %s",
  async (denied) => {
    bindNavigationSession("me", "org");
    const before = navigationAccess();
    const historySpaces: string[] = [];
    request.mockImplementation(async (input, init) => {
      const url = String(input);
      const space = new Headers(init?.headers).get("x-rakazo-space-id") ?? "";
      if (url.includes("/live-meetings/history")) {
        historySpaces.push(space);
        if (denied && space === "team")
          return Response.json({ code: "FORBIDDEN" }, { status: 403 });
        return Response.json({
          meetings: [
            {
              meetingId: `${space}-live`,
              meetingNumber: "012345678",
              title: space === "team" ? "项目历史周会" : "个人历史周会",
              spaceId: space,
              hostUserId: "me",
              groupId: null,
              calendarEventId: null,
              state: "ended",
              scheduledAt: null,
              startedAt: "2026-12-26T04:00:00Z",
              endedAt: "2026-12-26T05:00:00Z",
              humanCount: 2,
              botCount: 1,
              minutesFileId: null,
            },
          ],
          nextCursor: null,
        });
      }
      if (url.includes("ai-meetings"))
        return Response.json({
          ok: true,
          items: [],
          counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 },
          nextCursor: null,
        });
      return Response.json({ ok: true, items: [] });
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <QueryUserProvider value="me">
            <MemoryRouter initialEntries={["/w/tasks/meetings?tab=live"]}>
              <AiMeetingCenter uid="me" space="home" />
            </MemoryRouter>
          </QueryUserProvider>
        </QueryClientProvider>,
      ),
    );
    await vi.waitFor(() => expect(host.textContent).toContain("个人历史周会"));
    expect(host.textContent).toContain(denied ? "部分空间的会议记录不可用" : "项目历史周会");
    expect(request.mock.calls.some(([url]) => String(url).includes("/ai-meetings"))).toBe(false);
    expect(navigationAccess()).toBe(before);
    expect(historySpaces).toEqual(expect.arrayContaining(["home", "team"]));
  },
);

it("shows a meeting error instead of the single-space cache after a cross 401", async () => {
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    const space = new Headers(init?.headers).get("x-rakazo-space-id");
    if (url.includes("ai-meetings")) {
      if (space === null) return new Response(null, { status: 401 });
      return Response.json({
        ok: true,
        items: [reviewMeeting("home", "单空间缓存会议")],
        counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 },
        nextCursor: null,
      });
    }
    return Response.json({ ok: true, items: [] });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="me">
          <MemoryRouter initialEntries={["/w/tasks/meetings"]}>
            <AiMeetingCenter uid="me" space="home" />
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("会议暂不可用"));
  expect(host.textContent).not.toContain("单空间缓存会议");
});

it("keeps a successful space on a single 403 during the legacy fallback", async () => {
  bindNavigationSession("me", "org");
  const before = navigationAccess();
  request.mockImplementation(async (input, init) => {
    if (String(input).includes("/goals/overview")) return new Response(null, { status: 404 });
    if (new Headers(init?.headers).get("x-rakazo-space-id") === "team")
      return Response.json({ code: "FORBIDDEN" }, { status: 403 });
    return Response.json({
      spaceId: "home",
      kind: "private",
      bots: [],
      goals: [{ id: "g", title: "仍可查看的目标", status: "active", total: 0, completed: 0 }],
    });
  });
  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toContain("仍可查看的目标"));
  expect(navigationAccess()).toBe(before);
  expect(request).toHaveBeenCalledTimes(3);
});

it("shows a scoped refusal inside meetings and leaves navigation alone", async () => {
  bindNavigationSession("me", "org");
  const before = navigationAccess();
  request.mockImplementation(async () => Response.json({ code: "FORBIDDEN" }, { status: 403 }));
  await mount(<AiMeetingCenter uid="me" space="home" />, "/w/tasks/meetings?scope=team");
  await vi.waitFor(() => expect(host.textContent).toContain("会议暂不可用"));
  expect(request.mock.calls.map(([url]) => String(url))).toEqual([
    "/api/v1/torchling/ai-meetings?spaceId=team",
  ]);
  expect(navigationAccess()).toBe(before);
});

it("rethrows a goals 401 from the overview fallback instead of an empty list", async () => {
  request.mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/goals/overview"))
      return Response.json({ error: "missing" }, { status: 404 });
    if (url.includes("/api/torchling/goals")) return new Response(null, { status: 401 });
    return Response.json({ ok: true });
  });
  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toMatch(/登录已过期|无法读取目标|重试/));
  expect(host.textContent).not.toContain("暂无目标");
});

it("requests the goals overview once after a 403 or 500 and shows the error state", async () => {
  let overviewCalls = 0;
  request.mockImplementation(async (input) => {
    if (String(input).includes("/goals/overview")) {
      overviewCalls += 1;
      return Response.json({ error: "down" }, { status: 500 });
    }
    return Response.json({ ok: true });
  });
  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toMatch(/目标总览暂不可用|无法读取目标|重试/));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });
  expect(overviewCalls).toBe(1);
});

it("shows each space follower bot on cross-space goals", async () => {
  request.mockImplementation(async (input, init) => {
    const url = String(input);
    const space = new Headers(init?.headers).get("x-rakazo-space-id");
    if (url.includes("/goals/overview"))
      return Response.json({ error: "missing" }, { status: 404 });
    if (url === "/api/torchling/goals") {
      const team = space === "team";
      return Response.json({
        spaceId: team ? "team" : "home",
        kind: team ? "project" : "private",
        bots: [
          { id: team ? "bot-team" : "bot-home", name: team ? "项目跟进助手" : "个人跟进助手" },
        ],
        defaultBotId: team ? "bot-team" : "bot-home",
        goals: [
          {
            id: team ? "g-team" : "g-home",
            title: team ? "项目目标" : "个人目标",
            status: "active",
            botId: team ? "bot-team" : "bot-home",
            total: 0,
            completed: 0,
            spaceId: team ? "team" : "home",
            isOwner: true,
            canEdit: true,
          },
        ],
      });
    }
    return Response.json({ ok: true });
  });
  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toContain("项目目标"));
  expect(host.textContent).toContain("个人跟进助手");
  expect(host.textContent).toContain("项目跟进助手");
  expect(host.textContent).not.toContain("跟进 Bot 不可用");
});

it("filters goal stats after selecting a space capsule", async () => {
  request.mockImplementation(async (input) => {
    if (String(input).includes("/goals/overview"))
      return Response.json({
        uid: "me",
        visibleSpaces: spaces,
        bots: [
          { id: "bot-home", name: "个人跟进助手" },
          { id: "bot-team", name: "项目跟进助手" },
        ],
        counts: { total: 2, active: 2, paused: 0, achieved: 0 },
        goals: [
          {
            id: "g-home",
            title: "个人目标",
            status: "active",
            botId: "bot-home",
            total: 0,
            completed: 0,
            spaceId: "home",
            spaceName: "个人空间",
            isOwner: true,
            canEdit: true,
          },
          {
            id: "g-team",
            title: "项目目标",
            status: "paused",
            botId: "bot-team",
            total: 0,
            completed: 0,
            spaceId: "team",
            spaceName: "项目空间",
            isOwner: true,
            canEdit: true,
          },
        ],
      });
    return Response.json({ ok: true });
  });
  await mount(<Goals />, "/w/tasks/goals");
  await vi.waitFor(() => expect(host.textContent).toContain("项目目标"));
  const allStat = host.querySelector('[aria-label="目标状态概览"]');
  expect(allStat?.textContent).toContain("2");
  const teamChip = [...host.querySelectorAll("button")].find(
    (node) => node.textContent?.trim() === "项目空间",
  )!;
  await act(async () => {
    teamChip.click();
  });
  await vi.waitFor(() => expect(host.textContent).not.toContain("个人目标"));
  expect(host.textContent).toContain("项目目标");
  expect(host.querySelector('[aria-label="目标状态概览"]')?.textContent).toMatch(/全部\s*1|1/);
});
