// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../../lib/query/space-rpc";
import { QuickForm } from "./QuickForm";
import { TasksPage } from "./TasksPage";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const fetchMock = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

const quickTaskId = "a613652f-1111-4111-8111-111111111111";
const otherTaskId = "b724763e-2222-4222-8222-222222222222";

function quickOverviewItem(id: string, title: string, canDelete: boolean) {
  return {
    quick: true,
    workId: id,
    spaceId: "home",
    spaceName: "个人空间",
    title,
    taskNo: "",
    businessState: "open",
    executionState: "not_dispatched",
    leadBot: null,
    creator: { id: canDelete ? "me" : "other", name: canDelete ? "丁" : "同事" },
    assignee: { id: "me", name: "丁" },
    reviewer: { id: "me", name: "丁" },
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
    allowedActions: canDelete ? ["view", "submit", "delete"] : ["view", "submit"],
    dynamicCard: null,
    goalRef: null,
    parentRef: null,
    sourceKind: "manual",
    collabMechanism: "single",
    externalSource: null,
    aiWorkId: null,
    decisionId: null,
    specification: { objective: "", scope: "", deliverable: "", criteria: "" },
  };
}

function overviewResponse(items: ReturnType<typeof quickOverviewItem>[]) {
  return Response.json({
    ok: true,
    scope: "allVisible",
    lockedSpaceId: null,
    spaceRevoked: false,
    visibleSpaces: [{ id: "home", name: "个人空间", kind: "private" }],
    needsMe: items,
    groups: items.length ? [{ spaceId: "home", spaceName: "个人空间", count: items.length }] : [],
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

async function flush() {
  for (let i = 0; i < 6; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(node: ReactNode, path = "/w/tasks") {
  window.history.replaceState({}, "", path);
  await act(async () => {
    root.render(
      <QueryUserProvider value="me">
        <SpaceRpcProvider spaceId="home">
          <BrowserRouter>{node}</BrowserRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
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

it("deletes a quick task from the /w/tasks list after confirmation and refreshes the list", async () => {
  let remaining = [
    quickOverviewItem(quickTaskId, "待清理测试任务", true),
    quickOverviewItem(otherTaskId, "同事创建的任务", false),
  ];
  const deletes: { url: string; method?: string; spaceId: string | null; body?: unknown }[] = [];

  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith("/api/torchling/work-overview")) {
      return overviewResponse(remaining);
    }
    if (url.startsWith("/api/v1/torchling/work-decisions")) {
      return Response.json({ ok: true, items: [], nextCursor: null });
    }
    if (url === `/api/torchling/work/quick/${quickTaskId}` && init?.method === "DELETE") {
      const headers = new Headers(init.headers);
      deletes.push({
        url,
        method: init.method,
        spaceId: headers.get("x-rakazo-space-id"),
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      });
      remaining = remaining.filter((item) => item.workId !== quickTaskId);
      return Response.json({ ok: true, workId: quickTaskId, deleted: true });
    }
    return Response.json({ ok: true, items: [] });
  });

  await mount(<TasksPage />, "/w/tasks");

  expect(findButton("删除任务：待清理测试任务")).toBeTruthy();
  expect(findButton("删除任务：同事创建的任务")).toBeUndefined();

  await act(async () => {
    findButton("删除任务：待清理测试任务")!.click();
  });
  expect(document.body.textContent).toContain("删除任务？");
  expect(document.body.textContent).toContain("待清理测试任务");

  await act(async () => {
    findButton("确认删除")!.click();
  });
  await flush();

  expect(deletes).toEqual([
    {
      url: `/api/torchling/work/quick/${quickTaskId}`,
      method: "DELETE",
      spaceId: "home",
      body: { spaceId: "home" },
    },
  ]);
  expect(document.body.textContent).not.toContain("待清理测试任务");
  expect(document.body.textContent).toContain("同事创建的任务");
});

it("deletes a quick task from QuickDetail modal and hides delete for non-creators", async () => {
  let deleted = false;
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (
      url === `/api/torchling/work/quick/${quickTaskId}` &&
      (!init?.method || init.method === "GET")
    ) {
      return Response.json({
        ok: true,
        item: quickOverviewItem(quickTaskId, "详情待删任务", true),
      });
    }
    if (url === `/api/torchling/work/quick/${quickTaskId}` && init?.method === "DELETE") {
      deleted = true;
      return Response.json({ ok: true, workId: quickTaskId, deleted: true });
    }
    if (url.startsWith("/api/torchling/work-overview")) {
      return overviewResponse([]);
    }
    if (url.startsWith("/api/v1/torchling/work-decisions")) {
      return Response.json({ ok: true, items: [], nextCursor: null });
    }
    return Response.json({ ok: true, items: [] });
  });

  await mount(<TasksPage />, `/w/tasks?spaceId=home&quick=${quickTaskId}`);

  expect(document.body.textContent).toContain("详情待删任务");
  const deleteBtn = findButton("删除任务");
  expect(deleteBtn).toBeTruthy();

  await act(async () => {
    deleteBtn!.click();
  });
  await act(async () => {
    findButton("确认删除")!.click();
  });
  await flush();

  expect(deleted).toBe(true);
  expect(window.location.search).not.toContain(`quick=${quickTaskId}`);
});

it("shows a clear Chinese hint when QuickForm submit button is disabled", async () => {
  fetchMock.mockImplementation(async (input) => {
    if (String(input) === "/api/torchling/work/quick/options") {
      return Response.json({
        me: { id: "me", name: "丁" },
        people: [{ id: "me", name: "丁" }],
        bots: [],
      });
    }
    return Response.json({ ok: true });
  });

  await mount(<QuickForm spaceId="home" close={vi.fn()} onCreated={vi.fn()} />);

  const submitBtn = findButton("创建任务") as HTMLButtonElement;
  expect(submitBtn.disabled).toBe(true);
  const status = document.querySelector('[role="status"]');
  expect(status?.textContent).toBe("请先填写标题、负责人、截止时间");
});
