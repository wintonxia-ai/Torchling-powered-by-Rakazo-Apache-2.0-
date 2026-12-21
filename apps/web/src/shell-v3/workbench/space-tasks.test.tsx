// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpaceTasks } from "./space-tasks";
import type { Card } from "./target";

const card: Card = {
  mode: "organization",
  botId: "bot",
  name: "项目协调助手",
  label: "主 Bot",
  workspace: "我的进化组织",
  spaceId: "space/one",
  teamId: "team",
  serviceSpaceId: null,
  assignmentId: null,
  leader: true,
  color: "blue",
  avatarSet: "organic",
  shape: null,
  avatarUrl: null,
  lastVisibleActivityAt: null,
  preview: "",
  unread: 0,
};

vi.mock("./use-insight", () => ({
  useInsight: () => ({
    data: {
      data: {
        spaceId: card.spaceId,
        available: true,
        total: 3,
        counts: { running: 3, mine: 0, review: 0, done: 0, blocked: 0, total: 3 },
        orders: ["核对方案", "准备交付", "协调排期"].map((title, index) => ({
          ...card,
          id: `work&${index}`,
          state: "open",
          executionState: "not_dispatched",
          title,
          taskNo: `T-${1456 - index}`,
        })),
      },
    },
  }),
}));
vi.mock("../../pages/torchling/tasks/wave5/work-overview-api", () => ({
  useOverview: () => ({
    data: {
      items: ["me", "other"].map((targetUserId, index) => ({
        workId: `work&${index * 2}`,
        executionState: "needs_human",
        pendingDecision: { targetUserId },
      })),
    },
  }),
}));
vi.mock("../../pages/torchling/tasks/wave5/DynamicWorkCard", async (original) => ({
  ...(await original<typeof import("../../pages/torchling/tasks/wave5/DynamicWorkCard")>()),
  useDeskTranscript: () => ({ cards: [{ workId: "work&1", messageId: "anchor" }] }),
}));
vi.mock("../../pages/shell/chat/message-cards", () => ({ WorkMessageCards: () => null }));

let root: ReturnType<typeof createRoot>;
let router: ReturnType<typeof createMemoryRouter>;
let host: HTMLDivElement;
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("CSS", { ...window.CSS, escape: (id: string) => id });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  router = createMemoryRouter([
    {
      path: "/",
      element: (
        <>
          <aside style={{ width: 260 }}>
            <SpaceTasks uid="me" card={card} />
          </aside>
          <div data-message-id="anchor">
            <section aria-label="任务进度" />
          </div>
        </>
      ),
    },
    { path: "/w/tasks/list", element: <h1>任务详情</h1> },
  ]);
  await act(async () => root.render(<RouterProvider router={router} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  router.dispose();
  host.remove();
  vi.unstubAllGlobals();
});

function row(title: string) {
  return host.querySelector<HTMLAnchorElement>(`a[title="${title}"]`)!;
}
async function open(target: HTMLElement, workId: string) {
  await act(async () => target.click());
  const { pathname, search, state } = router.state.location;
  expect(pathname).toBe("/w/tasks/list");
  expect(Object.fromEntries(new URLSearchParams(search))).toEqual({
    spaceId: card.spaceId,
    workId,
  });
  expect(state.fromWorkbench).toMatchObject({ uid: "me", spaceId: card.spaceId, workId });
}

it("opens the current user's live decision from the row action", async () => {
  const task = row("核对方案");
  expect(task.textContent).toContain("等待人工决策");
  expect(row("协调排期").textContent).not.toContain("去拍板");
  const action = [...task.querySelectorAll("span")].find((span) => span.textContent === "去拍板");
  expect(action).toBeDefined();
  await open(action!, "work&0");
});

it("opens an undispatched task even when its chat progress card is visible", async () => {
  const anchor = host.querySelector<HTMLElement>('[aria-label="任务进度"]')!;
  anchor.scrollIntoView = vi.fn();
  const task = row("准备交付");
  expect(task.textContent).toContain("未派发");
  expect(task.tabIndex).toBe(0);
  task.focus();
  expect(document.activeElement).toBe(task);
  await open(task, "work&1");
  expect(anchor.scrollIntoView).not.toHaveBeenCalled();
});

it("reserves a separate full row for both statuses in a narrow directory", () => {
  expect(host.textContent).not.toContain("追踪");
  const task = row("核对方案");
  expect(task.querySelector("button")).toBeNull();
  expect(task.classList).toContain("cursor-pointer");
  expect(task.classList).toContain("flex-col");
  const heading = task.firstElementChild!;
  const details = task.lastElementChild!;
  expect(heading.querySelector(".truncate")).toBeTruthy();
  expect(heading.textContent).toContain("去拍板");
  expect(details.textContent).toContain("等待人工决策 · 尚未提交");
  expect(details.querySelector(".min-w-0.truncate")?.textContent).toBe(card.name);
  expect(details.querySelector('[title*="尚未提交"]')?.classList).toContain("shrink-0");
});
