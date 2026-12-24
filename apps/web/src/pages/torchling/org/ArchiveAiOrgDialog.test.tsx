// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { ArchiveAiOrgDialog } from "./ArchiveAiOrgDialog";
import type { Team } from "./studio";

vi.mock("../../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      uid: "user",
      admin: true,
      spaces: [{ id: "home", kind: "private" }],
    },
    refreshDirectory: async () => {},
  }),
}));

const team: Team = {
  id: "evo-1",
  space: "home",
  name: "我的 AI 进化组织",
  leader: "leader-1",
  edit: true,
  revision: 3,
  memberRevision: 2,
  isDefault: true,
  kind: "evolution",
};

let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
const posts: { action?: string; id?: string }[] = [];
let previewMode: "ok" | "fail-then-hang" = "ok";
let retrySignal: AbortSignal | undefined;

async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(flush);
    assertion();
  });
}

beforeEach(() => {
  posts.length = 0;
  previewMode = "ok";
  retrySignal = undefined;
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
  vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body ?? "{}")) as { action?: string; id?: string };
    posts.push(request);
    if (request.action === "archive_preview") {
      const previewCount = posts.filter((item) => item.action === "archive_preview").length;
      if (previewMode === "fail-then-hang" && previewCount === 1)
        return Response.json({ error: "预览失败" }, { status: 500 });
      if (previewMode === "fail-then-hang" && previewCount >= 2) {
        retrySignal = init?.signal ?? undefined;
        return new Promise<Response>((_resolve, reject) => {
          const abort = () =>
            reject(Object.assign(new Error("The operation was aborted."), { name: "AbortError" }));
          if (init?.signal?.aborted) {
            abort();
            return;
          }
          init?.signal?.addEventListener("abort", abort, { once: true });
        });
      }
      return Response.json({
        teamId: request.id ?? team.id,
        name: request.id === "custom-2" ? "另一组织" : team.name,
        isDefaultEvolution: request.id !== "custom-2",
        activeBotCount: request.id === "custom-2" ? 5 : 2,
        linkedBotCount: 1,
        activeWorkflowCount: 3,
        openTaskStateCount: 4,
        warning: "请确认影响后再解散",
      });
    }
    if (request.action === "archive")
      return Response.json({
        archived: true,
        teamId: team.id,
        spaceId: team.space,
        archivedBotIds: ["a", "b"],
        unlinkedBotIds: ["c"],
        archivedAt: "2026-12-24T08:10:00.000Z",
        disabledWorkflows: 3,
        closedTaskStates: 4,
      });
    throw Error("Unexpected request");
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

it("loads archive preview then keeps a completion receipt until 完成", async () => {
  const onClose = vi.fn();
  await act(async () =>
    root.render(
      <QueryUserProvider value="user">
        <MemoryRouter>
          <ArchiveAiOrgDialog team={team} onClose={onClose} />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await until(() => expect(posts.some((item) => item.action === "archive_preview")).toBe(true));
  const dialog = () => document.querySelector('[role="alertdialog"],[role="dialog"]');
  await until(() => expect(dialog()?.textContent).toContain("涉及活跃 Bot 2 个"));
  expect(dialog()?.textContent).toContain("请确认影响后再解散");
  expect(dialog()?.textContent).toContain("解散后不会在登录或升级时自动重建");
  const input = dialog()?.querySelector<HTMLInputElement>("#archive-team-name");
  await act(async () => {
    if (!input) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, team.name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const confirm = Array.from(dialog()?.querySelectorAll("button") ?? []).find(
    (button) => button.textContent === "确认解散组织",
  );
  await act(async () => confirm?.click());
  await until(() => expect(dialog()?.textContent).toContain("解散完成"));
  expect(onClose).not.toHaveBeenCalled();
  expect(dialog()?.textContent).toContain("已归档 Bot 2 个");
  expect(dialog()?.textContent).toContain("已解绑 Bot 1 个");
  expect(dialog()?.textContent).toContain("已停用工作流 3 个");
  expect(dialog()?.textContent).toContain("已关闭任务 4 个");
  const done = Array.from(dialog()?.querySelectorAll("button") ?? []).find(
    (button) => button.textContent === "完成",
  );
  await act(async () => done?.click());
  expect(onClose).toHaveBeenCalled();
});

it("aborts a retry preview when the dialog closes and clears leftover state for another team", async () => {
  previewMode = "fail-then-hang";
  const onClose = vi.fn();
  await act(async () =>
    root.render(
      <QueryUserProvider value="user">
        <MemoryRouter>
          <ArchiveAiOrgDialog team={team} onClose={onClose} />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  const dialog = () => document.querySelector('[role="alertdialog"],[role="dialog"]');
  await until(() => expect(dialog()?.textContent).toContain("重试"));
  await act(async () =>
    Array.from(dialog()?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent === "重试")
      ?.click(),
  );
  await until(() => expect(retrySignal).toBeTruthy());
  expect(retrySignal?.aborted).toBe(false);
  await act(async () =>
    Array.from(dialog()?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent === "取消")
      ?.click(),
  );
  expect(onClose).toHaveBeenCalled();
  expect(retrySignal?.aborted).toBe(true);

  previewMode = "ok";
  const other: Team = {
    ...team,
    id: "custom-2",
    space: "space-2",
    name: "另一组织",
    kind: "custom",
    isDefault: false,
  };
  await act(async () =>
    root.render(
      <QueryUserProvider value="user">
        <MemoryRouter>
          <ArchiveAiOrgDialog key={`${other.space}:${other.id}`} team={other} onClose={onClose} />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await until(() => expect(dialog()?.textContent).toContain("涉及活跃 Bot 5 个"));
  expect(dialog()?.textContent).toContain("输入「另一组织」以确认解散");
  expect(dialog()?.textContent).not.toContain("涉及活跃 Bot 2 个");
  expect(dialog()?.textContent).not.toContain("重试");
});
