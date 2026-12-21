// @vitest-environment jsdom
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { supervisionMessageCount } from "./loaded-messages";
import type { DetailRead, Supervision } from "./read-only-details";
import { WorkbenchDetails } from "./read-only-details";

const workspace = {
  activeSpaceId: "team",
  data: {
    uid: "u",
    bots: [{ id: "personal", isMain: true }],
    spaces: [
      { id: "team", kind: "ai-organization", name: "甲组" },
      { id: "home", kind: "private", name: "个人" },
      { id: "project", kind: "project", name: "项目" },
    ],
  },
};
vi.mock("../workspace-context", () => ({ useWorkspace: () => workspace }));
vi.mock("../Slot", () => ({ Slot: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock("./use-work-sources", () => ({ useRecentWork: () => ({}) }));
let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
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
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  workspace.activeSpaceId = "team";
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  root.queryClient.clear();
  vi.unstubAllGlobals();
});
it("reflects the inherited reply model and manual choice in the right rail", async () => {
  const key = ["enterprise-chat-model", "u", "b", "team"];
  const models = [
    { id: "m", position: 0, modelId: "tenant-chat" },
    { id: "n", position: 1, modelId: "selected-chat" },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ models, selected: null }))),
  );
  root.queryClient.setQueryData(key, { models, selected: null });
  const read = { ...target, status: "ready" as const };
  expect(await render(read, snapshot, undefined, "u")).toContain("默认继承（tenant-chat）");
  root.queryClient.setQueryData(key, { models, selected: "n" });
  expect(await render(read, snapshot, undefined, "u")).toContain("selected-chat");
});
const target = { botId: "b", threadId: "t", spaceId: "team" };
const snapshot = {
  botId: "b",
  threadId: "t",
  messages: [
    { threadId: "t", role: "user", blocks: [{ kind: "text", text: "本次内容" }] },
    { threadId: "foreign", role: "user", blocks: [{ kind: "text", text: "外部内容" }] },
  ],
  olderCursor: null,
  cursor: 1,
  run: null,
} as unknown as ThreadSnapshot;
async function render(
  read: DetailRead,
  snap: ThreadSnapshot | null = snapshot,
  supervision?: Supervision,
  user: string | null = null,
) {
  const bot = {
    id: "b",
    spaceId: workspace.activeSpaceId,
    threadId: "t",
    name: "实例",
    description: "受限名片",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  await act(async () =>
    root.render(
      <QueryUserProvider value={user}>
        <MemoryRouter>
          <WorkbenchDetails
            bot={bot}
            read={read}
            snapshot={snap}
            peers={[bot, { ...bot, id: "other", name: "其他实例" }]}
            openPeer={vi.fn()}
            supervision={supervision}
          />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  const aside = host.querySelector("aside")!;
  return aside.textContent ?? "";
}
it("counts only the active organization's verified thread and distinguishes zero from pending, failed and denied", async () => {
  const ready = { ...target, status: "ready" as const };
  expect(await render(ready)).toContain("1已载消息");
  expect(await render(ready, { ...snapshot, messages: [] })).toContain("0已载消息");
  expect(await render(ready, null)).toContain("加载中");
  expect(await render({ ...ready, status: "loading" })).toContain("加载中");
  expect(await render({ ...ready, status: "failed" })).toContain("加载失败");
  const hidden = await render({ ...ready, status: "denied" });
  expect(hidden).toContain("无权查看");
  expect(hidden).not.toMatch(/受限名片|本次内容|其他实例/);
});
it("does not use late responses, other spaces, group snapshots or a different Bot", async () => {
  const ready = { ...target, status: "ready" as const };
  for (const mismatch of [{ botId: "other" }, { threadId: "other" }, { groupId: "other" }]) {
    expect(await render(ready, { ...snapshot, ...mismatch })).toContain("加载中");
  }
  expect(await render({ ...ready, spaceId: "other" })).toContain("加载中");
  expect(await render(ready)).toContain("1已载消息");
});
it.each(["public", "project"] as const)(
  "requires the exact %s supervision identity in addition to the thread",
  async (kind) => {
    workspace.activeSpaceId = kind;
    const read = { ...target, spaceId: kind, status: "ready" as const };
    const bound = { ...read, userId: "u", kind, channel: "supervision" as const };
    expect(await render(read)).toContain("无权查看");
    expect(await render(read, snapshot, bound)).toContain("1已载消息");
    for (const update of [
      { userId: "other" },
      { threadId: "service" },
      { botId: "other" },
      { spaceId: "elsewhere" },
    ]) {
      expect(await render(read, snapshot, { ...bound, ...update })).toContain("无权查看");
    }
  },
);

it("counts the authenticated supervisor's loaded messages separately from service chats", () => {
  const card = { mode: "supervision", assignmentId: "a", spaceId: "team", botId: "b" };
  const data = {
    ...card,
    uid: "u",
    turns: [
      { id: "1", answer: null },
      { id: "1", answer: "ok" },
      { id: "2", answer: null },
    ],
  };
  expect(supervisionMessageCount("u", card, "ready", data)).toBe("3");
  expect(supervisionMessageCount("u", card, "ready", { ...data, turns: [] })).toBe("0");
  expect(supervisionMessageCount("u", card, "ready")).toBe("加载中");
  expect(supervisionMessageCount("u", card, "loading", data)).toBe("加载中");
  expect(supervisionMessageCount("u", card, "failed", data)).toBe("加载失败");
  expect(supervisionMessageCount("u", card, "denied", data)).toBe("无权查看");
  for (const delta of [{ uid: "x" }, { botId: "x" }, { spaceId: "x" }, { assignmentId: "x" }])
    expect(supervisionMessageCount("u", card, "ready", { ...data, ...delta })).toBe("无权查看");
  expect(supervisionMessageCount("u", { ...card, mode: "service" }, "ready", data)).toBe(
    "无权查看",
  );
});
