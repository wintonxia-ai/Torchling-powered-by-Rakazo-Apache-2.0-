// @vitest-environment jsdom
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { supervisionMessageCount } from "./loaded-messages";
import type { DetailRead, Supervision } from "./read-only-details";
import { WorkbenchDetails } from "./read-only-details";
import { Supervision as SupervisedConversation } from "./supervision";
import type { Card, Roster } from "./target";
import { DeskContext } from "./target";

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
const workspace = {
  activeSpaceId: "team",
  data: {
    uid: "u",
    admin: false,
    publicBots: [] as { id: string }[],
    bots: [
      { id: "personal", isMain: true },
      { id: "b", isMain: false },
    ],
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
  workspace.data.admin = false;
  workspace.data.publicBots = [];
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
  card?: Card,
  saved = vi.fn(),
) {
  const bot = {
    id: card?.botId ?? "b",
    color: "gray",
    spaceId: workspace.activeSpaceId,
    threadId: "t",
    name: "实例",
    description: "受限名片",
    instructions: "起草",
    updatedAt: "2026-12-14T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  await act(async () =>
    root.render(
      <QueryUserProvider value={user}>
        <MemoryRouter>
          <SpaceRpcProvider spaceId={bot.spaceId}>
            <Location />
            <DeskContext.Provider
              value={
                card
                  ? { card, spaceId: card.spaceId, uid: "u", open: vi.fn(), rpc: {} as never }
                  : null
              }
            >
              <WorkbenchDetails
                bot={bot}
                read={read}
                snapshot={snap}
                peers={[bot, { ...bot, id: "other", name: "其他实例" }]}
                openPeer={vi.fn()}
                supervision={supervision}
                onProfileSaved={saved}
              />
            </DeskContext.Provider>
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  const aside = host.querySelector("aside")!;
  return aside.textContent ?? "";
}
function Location() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}

const personal = {
  mode: "private",
  spaceId: "home",
  botId: "b",
  name: "实例",
  leader: false,
  assignmentId: null,
} as Card;
const readyHome = { ...target, spaceId: "home", status: "ready" as const };
const rosterKey = ["torchling", "workbench", "u"];
const editButton = 'aside [aria-label^="修改 Bot 名称"]';
const archiveButton = () =>
  [...host.querySelectorAll<HTMLButtonElement>("aside button")].find(
    (item) => item.textContent === "归档私人 Bot",
  );
const nameField = () => host.querySelector<HTMLInputElement>('aside input[aria-label="Bot 名称"]')!;
async function clickButton(element: HTMLElement) {
  await act(async () => {
    element.click();
    await flush();
  });
}
async function typeName(name: string) {
  const field = nameField();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, name);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function finish(key: string) {
  await act(async () => {
    nameField().dispatchEvent(
      key === "blur"
        ? new FocusEvent("focusout", { bubbles: true })
        : new KeyboardEvent("keydown", { key, bubbles: true }),
    );
    await flush();
  });
}

async function openPersonal() {
  workspace.activeSpaceId = "home";
  const writes = vi.fn();
  const saved = vi.fn();
  root.queryClient.setQueryData(rosterKey, {
    uid: "u",
    personal: [personal],
    organizations: [],
    supervision: [],
  });
  root.queryClient.setQueryData(["torchling", "directory", "u"], workspace.data);
  vi.stubGlobal("fetch", async (url: Request | string) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    const path = new URL(url.url).pathname;
    const input = (await url.json()).json;
    writes(path, input);
    return Response.json({
      json: path.endsWith("archive") ? { ok: true } : { id: "b", spaceId: "home", ...input },
    });
  });
  await render(readyHome, snapshot, undefined, "u", personal, saved);
  return { writes, saved };
}

it("rejects blank and long drafts and cancels edits without a write", async () => {
  const { writes } = await openPersonal();
  await clickButton(host.querySelector(editButton)!);
  await typeName("  ");
  await finish("Enter");
  expect(host.querySelector('aside [role="alert"]')?.textContent).toContain("请输入");
  await typeName("长".repeat(81));
  await finish("blur");
  expect(host.querySelector('aside [role="alert"]')?.textContent).toContain("80");
  await typeName("取消");
  await finish("Escape");
  expect(nameField()).toBeNull();
  expect(host.querySelector(editButton)?.textContent).toBe("实例");
  expect(writes).not.toHaveBeenCalled();
});

it.each(["Enter", "blur"])(
  "saves a trimmed rename on %s and updates the header and directories",
  async (key) => {
    const { writes, saved } = await openPersonal();
    await clickButton(host.querySelector(editButton)!);
    await typeName("  新名称 ");
    await finish(key);
    expect(writes).toHaveBeenCalledExactlyOnceWith("/rpc/bots/update", {
      botId: "b",
      name: "新名称",
    });
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: "b", name: "新名称" }));
    expect(root.queryClient.getQueryData<Roster>(rosterKey)?.personal[0]?.name).toBe("新名称");
    expect(root.queryClient.getQueryData(["torchling", "directory", "u"])).toMatchObject({
      bots: [{ id: "personal" }, { id: "b", name: "新名称" }],
    });
  },
);

it("updates the selected avatar in the shell and roster through bots.update", async () => {
  const { writes, saved } = await openPersonal();
  await clickButton(host.querySelector('aside [data-testid="avatar-studio-trigger"]')!);
  await clickButton(
    document.querySelector('[data-testid="avatar-studio"] button[aria-label="wedge"]')!,
  );
  const patch = writes.mock.calls[0]?.[1];
  expect(writes).toHaveBeenCalledExactlyOnceWith(
    "/rpc/bots/update",
    expect.objectContaining({ botId: "b", color: expect.stringContaining("::shape_") }),
  );
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ color: patch.color }));
  expect(root.queryClient.getQueryData<Roster>(rosterKey)?.personal[0]?.color).toBe(patch.color);
});

it("archives only after confirmation and replaces the route with the main Bot", async () => {
  const { writes } = await openPersonal();
  await clickButton(archiveButton()!);
  const dialog = document.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain("「实例」");
  expect(dialog.textContent).toContain("定时任务会暂停");
  expect(writes).not.toHaveBeenCalled();
  await clickButton(
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "确认归档")!,
  );
  expect(writes).toHaveBeenCalledExactlyOnceWith("/rpc/bots/archive", { botId: "b" });
  expect(root.queryClient.getQueryData<Roster>(rosterKey)?.personal).toEqual([]);
  expect(host.querySelector("output")?.textContent).toBe("/app/personal?spaceId=home");
});

it("never offers archive for the main, a different user's Bot or a catalog entry", async () => {
  workspace.activeSpaceId = "home";
  await render({ ...readyHome, botId: "personal" }, snapshot, undefined, "u", {
    ...personal,
    botId: "personal",
  });
  expect(host.querySelector(editButton)).toBeTruthy();
  expect(archiveButton()).toBeUndefined();
  await render({ ...readyHome, botId: "other" }, snapshot, undefined, "u", {
    ...personal,
    botId: "other",
  });
  expect(host.querySelector(editButton)).toBeNull();
  expect(archiveButton()).toBeUndefined();
  workspace.data.publicBots = [{ id: "b" }];
  await render(readyHome, snapshot, undefined, "u", personal);
  expect(host.querySelector(editButton)).toBeNull();
  expect(archiveButton()).toBeUndefined();
});

it("exposes organization identity only to an admin with an owner card", async () => {
  const card = { ...personal, spaceId: "team", mode: "organization" as const };
  await render({ ...target, status: "ready" }, snapshot, undefined, "u", card);
  expect(host.querySelector(editButton)).toBeNull();
  workspace.data.admin = true;
  await render({ ...target, status: "ready" }, snapshot, undefined, "u", card);
  expect(host.querySelector(editButton)).toBeTruthy();
  expect(archiveButton()).toBeUndefined();
});

it.each(["公共岗", "项目岗"])(
  "requires company administration and inspection to edit a supervised %s",
  async (label) => {
    const writes = vi.fn();
    const card = {
      ...personal,
      mode: "supervision" as const,
      label,
      spaceId: "resource",
      assignmentId: "assignment",
      canInspect: true,
    };
    const data = {
      uid: "u",
      assignmentId: "assignment",
      botId: "b",
      spaceId: "resource",
      turns: [],
      profile: { createdAt: "2026-12-14T00:00:00Z" },
    };
    const key = ["torchling", "supervision", "u", "assignment"];
    root.queryClient.setQueryData(key, data);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.includes("/supervision/")) {
        if (init?.method === "POST") writes(url, JSON.parse(String(init.body)));
        return Response.json(data);
      }
      return Response.json({ models: [], selected: null });
    });
    const show = async () =>
      act(async () => {
        root.render(
          <QueryUserProvider value="u">
            <MemoryRouter>
              <SupervisedConversation
                uid="u"
                card={card}
                assignment="assignment"
                drafts={new Map()}
                openMenu={vi.fn()}
                refresh={vi.fn()}
                revoke={vi.fn()}
              />
            </MemoryRouter>
          </QueryUserProvider>,
        );
        await flush();
      });
    await show();
    expect(host.querySelector(editButton)).toBeNull();
    workspace.data.admin = true;
    card.canInspect = false;
    await show();
    expect(host.querySelector(editButton)).toBeNull();
    card.canInspect = true;
    await show();
    expect(host.querySelector('aside [data-testid="avatar-studio-trigger"]')).toBeTruthy();
    expect(archiveButton()).toBeUndefined();
    await clickButton(host.querySelector(editButton)!);
    await typeName("新岗位");
    await finish("Enter");
    expect(writes).toHaveBeenCalledWith(
      "/api/v1/torchling/workbench/supervision/assignment?profile=1",
      { botId: "b", spaceId: "resource", name: "新岗位" },
    );
  },
);

it("TLP2-0004 saves the private instructions, card and bot memory through their own RPCs", async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  workspace.activeSpaceId = "home";
  const writes = vi.fn();
  const doc = { id: "note", path: "meetings.md", content: "原文", revision: 3 };
  vi.stubGlobal("fetch", async (url: Request | string, init?: RequestInit) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    const path = new URL(url.url).pathname;
    if (path.endsWith("/memory/budget"))
      return Response.json({ json: { documents: [], omitted: [] } });
    if (path.endsWith("/memory/list")) return Response.json({ json: [doc] });
    const input = (await url.json()).json;
    if (path.endsWith("/update"))
      writes(path, new Headers(init?.headers).get("x-rakazo-space-id"), input);
    return Response.json({
      json: path.endsWith("/memory/update")
        ? { ...doc, ...input }
        : { id: "b", instructions: "起草", ...input },
    });
  });
  const read = { ...target, spaceId: "home", status: "ready" as const };
  const text = await render(read, snapshot, undefined, "u");
  expect(text).not.toMatch(/API Key|模型覆写|外部密钥/);
  const open = async (title: string, selector: string) => {
    const summary = [...host.querySelectorAll("aside summary")].find((x) =>
      x.textContent?.includes(title),
    ) as HTMLElement;
    await act(async () => {
      summary.click();
      await flush();
    });
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.querySelector(selector)).toBeTruthy();
    });
  };
  const change = async (selector: string, value: string) => {
    const field = host.querySelector<HTMLTextAreaElement>(selector)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        field,
        value,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      await flush();
    });
  };
  const instructions = 'textarea[id$="-instructions"]';
  await open("补充指令与沟通偏好（选填）", instructions);
  await change(instructions, "撰写会议纪要");
  expect(writes).toHaveBeenCalledWith("/rpc/bots/update", "home", {
    botId: "b",
    instructions: "撰写会议纪要",
    expectedInstructions: "起草",
  });
  const card = 'textarea[aria-label="介绍给其他 Bot"]';
  await open("对外邮箱与简介", card);
  await change(card, "可以协助排期");
  expect(writes).toHaveBeenCalledWith("/rpc/bots/update", "home", {
    botId: "b",
    description: "可以协助排期",
  });
  await import("../../pages/space/KnowledgeSection");
  const memory = '[data-testid="bot-knowledge-memory"]';
  await open("长期记忆", `${memory} button`);
  expect(host.querySelector('input[aria-label="搜索知识库"]')).toBeTruthy();
  expect(host.textContent).toContain("新建文档");
  expect(host.textContent).toContain("从本机导入文档");
  await act(async () => host.querySelector<HTMLButtonElement>(`${memory} button`)!.click());
  await change(`${memory} textarea`, "每周一开例会");
  const save = [...host.querySelectorAll<HTMLButtonElement>(`${memory} button`)].find(
    (b) => b.textContent === "Save",
  );
  await act(async () => save!.click());
  expect(writes).toHaveBeenCalledWith("/rpc/memory/update", "home", {
    documentId: "note",
    botId: "b",
    content: "每周一开例会",
    expectedRevision: 3,
  });
});

it("keeps the organization and denied profiles read-only", async () => {
  expect(await render({ ...target, status: "ready" })).not.toMatch(
    /补充指令与沟通偏好（选填）|对外邮箱与简介|长期记忆/,
  );
  workspace.activeSpaceId = "home";
  expect(await render({ ...target, spaceId: "home", status: "denied" })).not.toMatch(
    /补充指令与沟通偏好（选填）|对外邮箱与简介|长期记忆/,
  );
});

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
