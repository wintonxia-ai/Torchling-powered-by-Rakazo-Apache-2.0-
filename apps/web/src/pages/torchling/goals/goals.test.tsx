// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { conversationPath, Goals } from "./index";

vi.mock("@lingui/react", async (original) => ({
  ...(await original()),
  Trans: ({ message, children }: { message?: string; children?: ReactNode }) => (
    <>{children ?? message}</>
  ),
}));
vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    activeSpaceId: "home",
    data: {
      uid: "user-yi",
      publicBots: [],
      spaces: [{ id: "home", name: "个人空间", kind: "private" }],
    },
  }),
}));

vi.mock("../../../components/doc-host/DocumentReferencesDrawer", () => ({
  TargetDocuments: () => null,
}));

vi.mock("./wave5/GoalCriteriaPanel", () => ({
  GoalCriteriaPanel: () => null,
}));

const goal = { id: "goal", botId: "a/b" };
it("keeps project goal conversations in messages", () => {
  const path = conversationPath("project", "p1", goal);
  expect(path).toBe("/w/messages?bot=a%2Fb&spaceId=p1&goalId=goal");
});
it("opens an organization coordinator in the original space", () => {
  expect(conversationPath("ai-organization", "team", goal)).toBe(
    "/app/a%2Fb?spaceId=team&goalId=goal",
  );
});

const fetchMock = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

const ownedGoalId = "d2ea5f44-1111-4111-8111-111111111111";
const otherGoalId = "e3fb6055-2222-4222-8222-222222222222";

function makeGoal(id: string, goalNo: string, title: string, isOwner: boolean) {
  return {
    id,
    goalNo,
    title,
    vision: "清理测试目标",
    metric: "完成 1 项验证",
    cadence: "weekly" as const,
    botId: "bot-main",
    status: "active" as const,
    revision: 1,
    isOwner,
    canEdit: isOwner,
    updatedAt: "2026-12-25T10:00:00.000Z",
    achievedAt: null,
    total: 0,
    completed: 0,
    latest: null,
    rounds: [],
    notes: [],
  };
}

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountGoals(path: string) {
  window.history.replaceState({}, "", path);
  await act(async () => {
    root.render(
      <BrowserRouter>
        <Goals />
      </BrowserRouter>,
    );
  });
  await flush();
}

function findButton(label: string) {
  return [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label,
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createQueryRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("YI-W3B2-GOAL-DELETE deletes creator goal from /w/tasks/goals list after confirmation and hides delete for non-owners", async () => {
  let remaining = [
    makeGoal(ownedGoalId, "G-002", "乙端测试目标", true),
    makeGoal(otherGoalId, "G-003", "同事共享目标", false),
  ];
  const deletes: { url: string; method?: string; spaceId: string | null; body?: unknown }[] = [];

  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/torchling/goals" && (!init?.method || init.method === "GET")) {
      return Response.json({
        spaceId: "home",
        kind: "private",
        bots: [{ id: "bot-main", name: "乙主助手" }],
        defaultBotId: "bot-main",
        goals: remaining,
      });
    }
    if (url === `/api/torchling/goals/${ownedGoalId}` && init?.method === "DELETE") {
      const headers = new Headers(init.headers);
      deletes.push({
        url,
        method: init.method,
        spaceId: headers.get("x-rakazo-space-id"),
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      });
      remaining = remaining.filter((item) => item.id !== ownedGoalId);
      return Response.json({ ok: true, id: ownedGoalId, goalId: ownedGoalId, deleted: true });
    }
    return Response.json({ error: "unexpected" }, { status: 404 });
  });

  await mountGoals("/w/tasks/goals?spaceId=home");

  await vi.waitFor(() => {
    expect(findButton("删除目标：乙端测试目标")).toBeTruthy();
  });
  expect(findButton("删除目标：同事共享目标")).toBeUndefined();
  expect(document.body.textContent).not.toContain("快速补建");
  expect(document.body.textContent).toContain("前往对话共创目标");
  expect(document.body.textContent).toContain("乙主助手");
  expect(document.body.textContent).not.toContain("跟进 Bot 不可用");

  await act(async () => {
    findButton("删除目标：乙端测试目标")!.click();
  });
  expect(document.body.textContent).toContain("删除目标？");
  expect(document.body.textContent).toContain("G-002");

  await act(async () => {
    findButton("确认删除")!.click();
  });
  await flush();

  await vi.waitFor(() => {
    expect(deletes).toEqual([
      {
        url: `/api/torchling/goals/${ownedGoalId}`,
        method: "DELETE",
        spaceId: "home",
        body: { spaceId: "home" },
      },
    ]);
    expect(document.body.textContent).not.toContain("乙端测试目标");
    expect(document.body.textContent).toContain("同事共享目标");
  });
});

it("YI-W3B2-GOAL-DELETE deletes creator goal from detail page with confirmation and returns to goal list", async () => {
  let deleted = false;
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/torchling/goals" && (!init?.method || init.method === "GET")) {
      return Response.json({
        spaceId: "home",
        kind: "private",
        bots: [{ id: "bot-main", name: "乙主助手" }],
        defaultBotId: "bot-main",
        goals: deleted ? [] : [makeGoal(ownedGoalId, "G-002", "详情待清理目标", true)],
      });
    }
    if (url === `/api/torchling/goals/${ownedGoalId}` && (!init?.method || init.method === "GET")) {
      return deleted
        ? Response.json({ error: "not found" }, { status: 404 })
        : Response.json(makeGoal(ownedGoalId, "G-002", "详情待清理目标", true));
    }
    if (url === `/api/torchling/goals/${ownedGoalId}` && init?.method === "DELETE") {
      deleted = true;
      return Response.json({ ok: true, id: ownedGoalId, goalId: ownedGoalId, deleted: true });
    }
    return Response.json({ error: "unexpected" }, { status: 404 });
  });

  await mountGoals(`/w/tasks/goals?spaceId=home&goalId=${ownedGoalId}`);

  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("详情待清理目标");
  });
  const deleteBtn = findButton("删除目标");
  expect(deleteBtn).toBeTruthy();

  await act(async () => {
    deleteBtn!.click();
  });
  expect(document.body.textContent).toContain("删除目标？");

  await act(async () => {
    findButton("确认删除")!.click();
  });
  await flush();

  await vi.waitFor(() => {
    expect(deleted).toBe(true);
    expect(window.location.search).not.toContain(`goalId=${ownedGoalId}`);
    expect(document.body.textContent).toContain("目标管理");
  });
});
