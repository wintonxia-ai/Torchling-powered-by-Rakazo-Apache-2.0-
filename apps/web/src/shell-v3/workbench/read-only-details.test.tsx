// @vitest-environment jsdom
import type {
  Bot,
  ComputerStatus,
  MemoryDocument,
  Routine,
  ThreadSnapshot,
} from "@rakazo/contracts";
import { defaultPosition, findBotTemplate } from "@rakazo/core";
import { flush } from "@rakazo/core/test-async";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { InlineComputerCard } from "../../components/messages/InlineComputerCard";
import { speaker } from "../../lib/calls/tts";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { closeAiOrgRoundtable } from "./AiOrgRoundtableDialog";
import { BotSettingsDialog } from "./bot-manage-dialog";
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
  refreshDirectory: vi.fn(),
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
vi.mock("../workspace-context", () => ({
  useWorkspace: () => workspace,
  useWorkspaceOptional: () => workspace,
}));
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
  closeAiOrgRoundtable();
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
  [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(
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

function mutationWrites(writes: ReturnType<typeof vi.fn>) {
  return writes.mock.calls.filter(([path]) => path !== "/rpc/artifacts/listSpace");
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
  expect(mutationWrites(writes)).toEqual([]);
});

it.each(["Enter", "blur"])(
  "saves a trimmed rename on %s and updates the header and directories",
  async (key) => {
    const { writes, saved } = await openPersonal();
    await clickButton(host.querySelector(editButton)!);
    await typeName("  新名称 ");
    await finish(key);
    expect(mutationWrites(writes)).toEqual([["/rpc/bots/update", { botId: "b", name: "新名称" }]]);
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
  const patch = mutationWrites(writes).find(([path]) => path === "/rpc/bots/update")?.[1] as {
    color: string;
  };
  expect(mutationWrites(writes)).toEqual([
    [
      "/rpc/bots/update",
      expect.objectContaining({ botId: "b", color: expect.stringContaining("::shape_") }),
    ],
  ]);
  expect(saved).toHaveBeenCalledWith(expect.objectContaining({ color: patch.color }));
  expect(root.queryClient.getQueryData<Roster>(rosterKey)?.personal[0]?.color).toBe(patch.color);
});

it("archives only after confirmation and replaces the route with the main Bot", async () => {
  const { writes } = await openPersonal();
  await clickButton(
    host.querySelector<HTMLButtonElement>('aside [data-testid="bot-settings-button"]')!,
  );
  await clickButton(archiveButton()!);
  const dialog = document.querySelector('[role="alertdialog"]')!;
  expect(dialog.textContent).toContain("「实例」");
  expect(dialog.textContent).toContain("定时任务会暂停");
  expect(writes.mock.calls.some(([path]) => path === "/rpc/bots/archive")).toBe(false);
  await clickButton(
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "确认归档")!,
  );
  expect(writes).toHaveBeenCalledWith("/rpc/bots/archive", { botId: "b" });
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

it("TLP2-0004 moves low-frequency settings into the Settings dialog and de-geekifies right-rail memory", async () => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  workspace.activeSpaceId = "home";
  const writes = vi.fn();
  let memoryDoc: MemoryDocument = {
    id: "note",
    scope: "bot",
    botId: "b",
    path: "MEMORY.md",
    content: "# 实例\n\n- 原有记忆条目\n",
    revision: 3,
    updatedAt: "2026-12-25T08:00:00Z",
  };
  vi.stubGlobal("fetch", async (url: Request | string, init?: RequestInit) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    const path = new URL(url.url).pathname;
    if (path.endsWith("/memory/list")) return Response.json({ json: [memoryDoc] });
    const input = (await url.json()).json;
    if (path.endsWith("/update")) {
      writes(path, new Headers(init?.headers).get("x-rakazo-space-id"), input);
    }
    if (path.endsWith("/memory/update")) {
      memoryDoc = { ...memoryDoc, content: input.content, revision: memoryDoc.revision + 1 };
      return Response.json({ json: memoryDoc });
    }
    return Response.json({
      json: { id: "b", instructions: "起草", ...input },
    });
  });
  const read = { ...target, spaceId: "home", status: "ready" as const };
  const text = await render(read, snapshot, undefined, "u");
  expect(text).not.toMatch(/API Key|模型覆写|外部密钥|补充指令与沟通偏好（选填）/);
  expect(host.querySelector("aside summary")).toBeNull();
  expect(host.querySelector('aside [data-testid="avatar-edit-badge"]')).toBeTruthy();

  // Open BotSettingsDialog via prominent「管理」button in the living colleague card
  const settingsBtn = host.querySelector<HTMLButtonElement>(
    'aside [data-testid="bot-settings-button"]',
  )!;
  expect(settingsBtn.textContent).toContain("管理");
  expect(settingsBtn.textContent).not.toContain("设置");
  await clickButton(settingsBtn);
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  expect(dialog).toBeTruthy();

  const changeTextarea = async (selector: string, value: string) => {
    const field = dialog.querySelector<HTMLTextAreaElement>(selector)!;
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

  await changeTextarea('textarea[id$="-instructions"]', "撰写会议纪要");
  expect(writes).toHaveBeenCalledWith("/rpc/bots/update", "home", {
    botId: "b",
    instructions: "撰写会议纪要",
    expectedInstructions: "起草",
  });

  await changeTextarea('textarea[aria-label="介绍给其他 Bot"]', "可以协助排期");
  expect(writes).toHaveBeenCalledWith("/rpc/bots/update", "home", {
    botId: "b",
    description: "可以协助排期",
  });

  const memoryTab = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "长期记忆",
  )!;
  await clickButton(memoryTab);
  await vi.waitFor(async () => {
    await act(flush);
    expect(document.body.textContent).toContain("原有记忆条目");
  });
  expect(document.body.textContent).not.toMatch(
    /搜索知识库|新建文档|从本机导入文档|导入 Markdown|200 KB/,
  );

  const addInput = document.querySelector<HTMLInputElement>(
    '[data-testid="bot-memory-add-input"]',
  )!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      addInput,
      "每周一开例会",
    );
    addInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await clickButton(
    document.querySelector<HTMLButtonElement>('[data-testid="bot-memory-add-submit"]')!,
  );
  expect(writes).toHaveBeenCalledWith("/rpc/memory/update", "home", {
    documentId: "note",
    botId: "b",
    content: "# 实例\n\n- 原有记忆条目\n- 每周一开例会\n",
    expectedRevision: 3,
  });
});

it("keeps the organization and denied profiles read-only without edit badges or write controls", async () => {
  const orgText = await render({ ...target, status: "ready" });
  expect(orgText).not.toMatch(/补充指令与沟通偏好（选填）|搜索知识库|新建文档|导入 Markdown/);
  expect(host.querySelector('aside [data-testid="bot-settings-button"]')?.textContent).toContain(
    "管理",
  );
  expect(host.querySelector('aside [data-testid="bot-voice-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-persona-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-memory-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="avatar-edit-badge"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-persona-open"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="workbench-routine-create"]')).toBeNull();
  expect(
    host.querySelector('aside [data-testid="workbench-routine-card"] [role="switch"]'),
  ).toBeNull();
  workspace.activeSpaceId = "home";
  expect(await render({ ...target, spaceId: "home", status: "denied" })).not.toMatch(
    /补充指令与沟通偏好（选填）|工作人设|长期记忆|例行任务/,
  );
});

it("counts only the active organization's verified thread and distinguishes zero from pending, failed and denied", async () => {
  const ready = { ...target, status: "ready" as const };
  expect(await render(ready)).toContain("例行任务");
  expect(await render(ready)).not.toContain("加载中");
  expect(await render(ready, { ...snapshot, messages: [] })).not.toContain("加载中");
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
  expect(await render(ready)).toContain("例行任务");
});
it.each(["public", "project"] as const)(
  "requires the exact %s supervision identity in addition to the thread",
  async (kind) => {
    workspace.activeSpaceId = kind;
    const read = { ...target, spaceId: kind, status: "ready" as const };
    const bound = { ...read, userId: "u", kind, channel: "supervision" as const };
    expect(await render(read)).toContain("无权查看");
    expect(await render(read, snapshot, bound)).toContain("例行任务");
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

it("lets an editable personal Bot switch voice, toggle autoSpeak, and preview in the right rail", async () => {
  workspace.activeSpaceId = "home";
  const writes = vi.fn();
  const saved = vi.fn();
  const speakSpy = vi.spyOn(speaker, "speak").mockResolvedValue(undefined);
  vi.stubGlobal("fetch", async (url: Request | string) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    const path = new URL(url.url).pathname;
    const input = (await url.json()).json;
    writes(path, input);
    return Response.json({
      json: { id: "b", spaceId: "home", voiceId: "zf_xiaoxiao", autoSpeak: false, ...input },
    });
  });
  const bot = {
    id: "b",
    color: "gray",
    spaceId: "home",
    threadId: "t",
    name: "实例",
    description: "受限名片",
    instructions: "起草",
    voiceId: "zf_xiaoxiao",
    autoSpeak: false,
    updatedAt: "2026-12-14T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  try {
    await act(async () =>
      root.render(
        <QueryUserProvider value="u">
          <MemoryRouter>
            <SpaceRpcProvider spaceId="home">
              <DeskContext.Provider
                value={{
                  card: personal,
                  spaceId: "home",
                  uid: "u",
                  open: vi.fn(),
                  rpc: {} as never,
                }}
              >
                <WorkbenchDetails
                  bot={bot}
                  read={readyHome}
                  snapshot={snapshot}
                  peers={[bot]}
                  openPeer={vi.fn()}
                  onProfileSaved={saved}
                  voiceStatus={{
                    configured: true,
                    ready: true,
                    transcribe: true,
                    enterprise: true,
                    provider: "openai-compatible",
                    voiceId: "zf_xiaoxiao",
                  }}
                  voiceRpc={{
                    voices: vi.fn(async () => [
                      { id: "zf_xiaoxiao", label: "晓晓" },
                      { id: "zm_yunxi", label: "云希" },
                    ]),
                  }}
                />
              </DeskContext.Provider>
            </SpaceRpcProvider>
          </MemoryRouter>
        </QueryUserProvider>,
      ),
    );
    await act(flush);

    expect(host.querySelector('aside [data-testid="bot-voice-card"]')).toBeNull();
    await clickButton(
      host.querySelector<HTMLButtonElement>('aside [data-testid="bot-settings-button"]')!,
    );
    const card = document.querySelector('[data-testid="bot-voice-card"]')!;
    expect(card.textContent).toContain("对话声音");
    expect(card.textContent).toContain("晓晓");

    await clickButton(card.querySelector('[data-testid="bot-voice-preview"]')!);
    expect(speakSpy).toHaveBeenCalledWith("你好，这是我回复时的对话声音。", {
      spaceId: "home",
      voiceId: "zf_xiaoxiao",
    });

    const trigger = card.querySelector<HTMLElement>('[role="combobox"]')!;
    await act(async () => trigger.click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) =>
      node.textContent?.includes("云希"),
    );
    expect(option).toBeTruthy();
    await act(async () => {
      option!.click();
      await flush();
    });
    expect(writes).toHaveBeenCalledWith("/rpc/bots/update", { botId: "b", voiceId: "zm_yunxi" });
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ id: "b", voiceId: "zm_yunxi" }));

    const toggle = card.querySelector<HTMLElement>('[role="switch"]')!;
    await act(async () => {
      toggle.click();
      await flush();
    });
    expect(writes).toHaveBeenCalledWith("/rpc/bots/update", { botId: "b", autoSpeak: true });
  } finally {
    speakSpy.mockRestore();
  }
});

it("keeps BotVoiceCard strictly read-only in supervision mode without writes", async () => {
  workspace.activeSpaceId = "public";
  const writes = vi.fn();
  vi.stubGlobal("fetch", async (url: Request | string) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    writes(new URL(url.url).pathname);
    return Response.json({ json: {} });
  });
  const read = { ...target, spaceId: "public", status: "ready" as const };
  const bound = { ...read, userId: "u", kind: "public" as const, channel: "supervision" as const };
  const bot = {
    id: "b",
    color: "gray",
    spaceId: "public",
    threadId: "t",
    name: "公共服务Bot",
    description: "",
    instructions: "",
    voiceId: "zf_xiaoxiao",
    autoSpeak: true,
    updatedAt: "2026-12-14T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <SpaceRpcProvider spaceId="public">
            <WorkbenchDetails
              bot={bot}
              read={read}
              snapshot={snapshot}
              peers={[bot]}
              openPeer={vi.fn()}
              supervision={bound}
              onProfileSaved={vi.fn()}
              voiceStatus={{
                configured: true,
                ready: true,
                transcribe: true,
                enterprise: true,
                provider: "openai-compatible",
                voiceId: "zf_xiaoxiao",
              }}
              voiceRpc={{
                voices: vi.fn(async () => [{ id: "zf_xiaoxiao", label: "晓晓" }]),
              }}
            />
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);

  expect(host.querySelector('aside [data-testid="bot-voice-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-persona-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-memory-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="avatar-edit-badge"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-settings-button"]')?.textContent).toContain(
    "管理",
  );
  await clickButton(
    host.querySelector<HTMLButtonElement>('aside [data-testid="bot-settings-button"]')!,
  );
  const card = document.querySelector('[data-testid="bot-voice-card"]')!;
  expect(card.textContent).toContain("只读");
  await vi.waitFor(() => {
    expect(document.querySelector('[data-testid="bot-voice-card"]')?.textContent).toContain("晓晓");
  });
  expect(card.querySelector('[role="combobox"]')).toBeNull();
  expect(card.querySelector('[role="switch"]')).toBeNull();
  expect(card.querySelector('[data-testid="bot-voice-preview"]')).toBeNull();
  expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
  expect(host.querySelector('aside [data-testid="workbench-computer-card"]')).toBeNull();
  expect(writes).not.toHaveBeenCalled();
});

it("renders the simplified right rail for a personal owner without create or persona tiles", async () => {
  workspace.activeSpaceId = "home";
  vi.stubGlobal("fetch", async () => Response.json({ models: [], selected: null }));
  const onToggle = vi.fn();
  const onCreate = vi.fn();
  const onEdit = vi.fn();
  const setComputer = vi.fn(async () => ({ ok: true }));
  const routine = {
    id: "r1",
    botId: "b",
    name: "每日早报汇总",
    prompt: "汇总今日待办",
    crons: ["0 9 * * *"],
    timezone: "Asia/Shanghai",
    active: true,
    notify: true,
    inChat: false,
    webhookEnabled: false,
    githubEnabled: false,
    messageProvider: null,
    emailSenders: null,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    watch: null,
    watchState: null,
    lastRunAt: null,
    nextRunAt: "2026-12-26T01:00:00Z",
    endsAt: null,
    createdAt: "2026-12-14T00:00:00Z",
  } as Routine;
  const disabledComputer = {
    botId: "b",
    mode: "dedicated",
    kind: "docker",
    state: "stopped",
    controlHolder: "none",
    controlBotId: null,
    takeoverRequested: false,
    screenAvailable: false,
    screenWidth: 1280,
    screenHeight: 800,
    homeRevision: null,
    busyBotName: null,
    canUpdate: false,
    terminalAvailable: false,
    managedDesktop: { enabled: false },
  } as ComputerStatus;
  const bot = {
    id: "b",
    color: "gray",
    spaceId: "home",
    threadId: "t",
    name: "周报助手",
    description: "帮你自动整理团队周报与待办",
    instructions: "使用要点式中文输出",
    voiceId: "zf_xiaoxiao",
    autoSpeak: false,
    updatedAt: "2026-12-25T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <SpaceRpcProvider spaceId="home">
            <DeskContext.Provider
              value={{
                card: personal,
                spaceId: "home",
                uid: "u",
                open: vi.fn(),
                rpc: {} as never,
              }}
            >
              <WorkbenchDetails
                bot={bot}
                read={readyHome}
                snapshot={snapshot}
                peers={[bot]}
                openPeer={vi.fn()}
                onProfileSaved={vi.fn()}
                computer={disabledComputer}
                computerRpc={{
                  status: vi.fn(async () => disabledComputer),
                  preview: vi.fn(async () => ({ image: null })),
                  boot: vi.fn(),
                  stop: vi.fn(),
                  screenUrl: vi.fn(async () => ({ url: null })),
                }}
                computerSetRpc={setComputer}
                routineList={{
                  routines: [routine],
                  loaded: true,
                  onToggle,
                  onCreate,
                  onEdit,
                  onOpenAll: vi.fn(),
                }}
                initialMemoryDocuments={[
                  {
                    id: "m1",
                    scope: "bot",
                    botId: "b",
                    path: "MEMORY.md",
                    content: "# 周报助手\n\n- 偏好简洁中文\n",
                    revision: 1,
                    updatedAt: "2026-12-25T00:00:00Z",
                  },
                ]}
              />
            </DeskContext.Provider>
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);

  // Living card header & Persona / Memory rounded cards
  expect(host.querySelector('aside [data-testid="living-colleague-card"]')?.textContent).toContain(
    "周报助手",
  );
  expect(host.querySelector('aside [data-testid="living-card-status"]')?.textContent).toContain(
    "休眠中",
  );
  expect(host.querySelector('aside [data-testid="bot-persona-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-memory-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-voice-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="workbench-ledger-card"]')).toBeTruthy();
  expect(host.querySelector('aside [data-testid="bot-settings-button"]')?.textContent).toContain(
    "管理",
  );

  const routineCard = host.querySelector('aside [data-testid="workbench-routine-card"]')!;
  expect(routineCard.textContent).toContain("每日早报汇总");
  expect(routineCard.querySelector('[data-testid="workbench-routine-create"]')).toBeNull();
  await clickButton(routineCard.querySelector<HTMLElement>('[role="switch"]')!);
  expect(onToggle).toHaveBeenCalledWith(routine, false);
  expect(onCreate).not.toHaveBeenCalled();

  // ② Disabled computer card quick-enable & harness link
  expect(
    host
      .querySelector('aside [data-testid="workbench-computer-harness-link"]')
      ?.getAttribute("href"),
  ).toBe("/w/capability/harness");
  await clickButton(
    host.querySelector<HTMLButtonElement>('aside [data-testid="workbench-computer-enable"]')!,
  );
  expect(setComputer).toHaveBeenCalledWith({
    botId: "b",
    mode: "team",
    managedDesktop: true,
  });
});

it("splits BotSettingsDialog into read-only D2 position card (collapsible) and blank D3 preferences for legacy BOT-001 accounts, and renders full Bot name without tight truncation", async () => {
  workspace.activeSpaceId = "home";
  const legacy = findBotTemplate("BOT-001")!.instructions;
  const pos = defaultPosition("ROLE-001");
  const writes = vi.fn();
  const saved = vi.fn();
  const mainCard = {
    ...personal,
    botId: "personal",
    name: "Torchling · xwt",
    leader: true,
  } as Card;
  const mainBot = {
    id: "personal",
    color: "gray",
    spaceId: "home",
    threadId: "t",
    name: "Torchling · xwt",
    description: "",
    instructions: legacy,
    updatedAt: "2026-12-25T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;

  vi.stubGlobal("fetch", async (url: Request | string) => {
    if (typeof url === "string") {
      if (url.includes("/insights/context")) {
        return Response.json({
          uid: "u",
          botId: "personal",
          assignmentId: null,
          spaceId: "home",
          data: {
            roles: [
              {
                name: "私人主助手 · 标准岗位",
                roleId: "ROLE-001",
                revision: 1,
                fields: [
                  pos.positioning,
                  pos.responsibilities.join("\n"),
                  pos.boundaries.join("\n"),
                  pos.acceptanceCriteria.join("\n"),
                  "",
                  "",
                ],
              },
            ],
          },
        });
      }
      return Response.json({ models: [], selected: null });
    }
    const path = new URL(url.url).pathname;
    const input = (await url.json()).json;
    writes(path, input);
    if (path.endsWith("/bots/get")) {
      return Response.json({ json: { ...mainBot, instructionHistory: [] } });
    }
    return Response.json({
      json: { ...mainBot, ...input },
    });
  });

  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <SpaceRpcProvider spaceId="home">
            <Location />
            <DeskContext.Provider
              value={{
                card: mainCard,
                spaceId: "home",
                uid: "u",
                open: vi.fn(),
                rpc: {} as never,
              }}
            >
              <WorkbenchDetails
                bot={mainBot}
                read={{ botId: "personal", threadId: "t", spaceId: "home", status: "ready" }}
                snapshot={{ ...snapshot, botId: "personal" }}
                peers={[mainBot]}
                openPeer={vi.fn()}
                onProfileSaved={saved}
              />
            </DeskContext.Provider>
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);

  // 1) Top living-card Bot name uses 2-line wrap + full title instead of tight single-line truncate
  const nameEl = host.querySelector<HTMLElement>('aside [data-testid="living-card-bot-name"]')!;
  expect(nameEl.textContent).toBe("Torchling · xwt");
  expect(nameEl.getAttribute("title")).toBe("Torchling · xwt");
  expect(nameEl.className).toContain("line-clamp-2");
  expect(nameEl.className).not.toContain("truncate");
  const settingsBtn = host.querySelector<HTMLButtonElement>(
    'aside [data-testid="bot-settings-button"]',
  )!;
  expect(settingsBtn.className).toContain("whitespace-nowrap");

  expect(host.querySelector('aside [data-testid="bot-persona-card"]')).toBeNull();

  // 3) Open BotSettingsDialog: upper read-only D2 position card (collapsed by default) + lower blank D3 preference
  await clickButton(settingsBtn);
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  expect(dialog).toBeTruthy();

  const positionCard = dialog.querySelector<HTMLElement>(
    '[data-testid="bot-settings-position-card"]',
  )!;
  expect(positionCard.textContent).toContain("所属岗位");
  expect(positionCard.textContent).toContain("只读");
  expect(positionCard.querySelector('[data-testid="bot-position-name"]')?.textContent).toBe(
    "私人主助手 · 标准岗位",
  );
  expect(positionCard.querySelector("textarea")).toBeNull();
  expect(positionCard.querySelector('[data-testid="bot-position-details"]')).toBeNull();

  // Expand full read-only D2 duties
  const toggle = positionCard.querySelector<HTMLButtonElement>(
    '[data-testid="bot-position-toggle"]',
  )!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await clickButton(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const details = positionCard.querySelector<HTMLElement>('[data-testid="bot-position-details"]')!;
  expect(details.textContent).toContain("岗位定位");
  expect(details.textContent).toContain("核心职责");
  expect(details.textContent).toContain("边界与禁区");
  expect(details.textContent).toContain("交付与验收标准");
  expect(details.textContent).toContain("不得替用户批准高风险操作");

  // Lower D3 textarea starts blank with plain-Chinese placeholder and saves with expectedInstructions: ""
  const d3Textarea = dialog.querySelector<HTMLTextAreaElement>('textarea[id$="-instructions"]')!;
  expect(d3Textarea.value).toBe("");
  expect(d3Textarea.placeholder).toContain("汇报先说结论再说原因");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
      d3Textarea,
      "重要审批先列三个选项给我选",
    );
    d3Textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    d3Textarea.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await flush();
  });
  expect(writes).toHaveBeenCalledWith("/rpc/bots/update", {
    botId: "personal",
    instructions: "重要审批先列三个选项给我选",
    expectedInstructions: "",
  });
  expect(saved).toHaveBeenCalledWith(
    expect.objectContaining({ id: "personal", instructions: "重要审批先列三个选项给我选" }),
  );

  // Clicking「去岗位管理调整」navigates to the bot's position management panel
  const manageBtn = positionCard.querySelector<HTMLButtonElement>(
    '[data-testid="bot-position-manage-button"]',
  )!;
  expect(manageBtn.textContent).toContain("去岗位管理调整");
  await clickButton(manageBtn);
  expect(host.querySelector("output")?.textContent).toBe(
    "/w/org/ai-orgs/bots/personal?panel=positions",
  );
});

it("hides「去岗位管理调整」in BotSettingsDialog when the user lacks position management permission", async () => {
  const bot = {
    id: "b",
    color: "gray",
    spaceId: "home",
    threadId: "t",
    name: "协作助手",
    description: "",
    instructions: "",
    updatedAt: "2026-12-25T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  vi.stubGlobal("fetch", async () => Response.json({ json: { ...bot, instructionHistory: [] } }));
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <SpaceRpcProvider spaceId="home">
            <BotSettingsDialog
              bot={bot}
              open
              editable
              canManagePosition={false}
              onOpenChange={vi.fn()}
              onSaved={vi.fn()}
            />
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  expect(dialog.querySelector('[data-testid="bot-settings-position-card"]')).toBeTruthy();
  expect(dialog.querySelector('[data-testid="bot-position-manage-button"]')).toBeNull();
});

it("R1-A-02: never mounts WorkbenchComputerCard or fires POST /rpc/computer/status when switching across AI org seat bots, and InlineComputerCard guards non-private spaces", async () => {
  workspace.activeSpaceId = "team";
  const computerStatusCalls = vi.fn(async () => ({
    botId: "seat-1",
    mode: "dedicated",
    kind: "docker",
    state: "stopped",
  }));
  const fetchSpy = vi.fn(async () => Response.json({ models: [], selected: null }));
  vi.stubGlobal("fetch", fetchSpy);

  const seats = ["seat-1", "seat-2", "seat-3", "seat-4"].map((id, index) => ({
    id,
    color: "gray",
    spaceId: "team",
    threadId: `thread-${id}`,
    name: `组织席位 ${index + 1}`,
    description: "AI 组织成员",
    instructions: "",
    updatedAt: "2026-12-25T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  })) as Bot[];

  for (const seat of seats) {
    const orgCard = {
      mode: "organization" as const,
      spaceId: "team",
      botId: seat.id,
      name: seat.name,
      leader: seat.id === "seat-1",
      assignmentId: null,
    } as Card;
    await act(async () =>
      root.render(
        <QueryUserProvider value="u">
          <MemoryRouter>
            <SpaceRpcProvider spaceId="team">
              <DeskContext.Provider
                value={{
                  card: orgCard,
                  spaceId: "team",
                  uid: "u",
                  open: vi.fn(),
                  rpc: { computer: { status: computerStatusCalls } } as never,
                }}
              >
                <WorkbenchDetails
                  bot={seat}
                  read={{
                    botId: seat.id,
                    threadId: seat.threadId,
                    spaceId: "team",
                    status: "ready",
                  }}
                  snapshot={{ ...snapshot, botId: seat.id, threadId: seat.threadId }}
                  peers={seats}
                  openPeer={vi.fn()}
                  computerRpc={{ status: computerStatusCalls as never }}
                />
              </DeskContext.Provider>
            </SpaceRpcProvider>
          </MemoryRouter>
        </QueryUserProvider>,
      ),
    );
    await act(flush);
    expect(host.querySelector('aside [data-testid="workbench-computer-card"]')).toBeNull();
  }
  expect(computerStatusCalls).not.toHaveBeenCalled();

  // InlineComputerCard also refuses to fire computer.status for non-private spaceKind
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <InlineComputerCard
          blocks={[{ kind: "steps", steps: [{ label: "browser_navigate", count: 1 }] }]}
          uid="u"
          spaceId="team"
          botId="seat-1"
          spaceKind="ai-organization"
          rpc={{ status: computerStatusCalls as never }}
        />
      </QueryUserProvider>,
    ),
  );
  await act(flush);
  expect(host.querySelector('[data-testid="inline-computer-card"]')).toBeNull();
  expect(computerStatusCalls).not.toHaveBeenCalled();
});

it.each([true, false])(
  "requires an owned organization in the exact workbench space before dissolution (%s)",
  async (owner) => {
    const teamId = "43cfb7fa-2e63-4dd2-8e77-2b855d2180d5";
    const team = {
      id: teamId,
      space: "team",
      leader: "b",
      name: "甲组",
      kind: "custom",
      charter: "协作",
      revision: 3,
      memberRevision: 4,
      members: [],
      pending: null,
    };
    const actions: string[] = [];
    vi.stubGlobal("fetch", async (input: Request | string, init?: RequestInit) => {
      if (!String(input).includes("ai-organizations"))
        return Response.json({ models: [], selected: null });
      if (!init?.body)
        return Response.json({
          templates: [],
          items: owner && !actions.includes("archive") ? [team] : [],
        });
      const op = JSON.parse(String(init.body));
      actions.push(op.action);
      expect(new Headers(init.headers).get("x-rakazo-space-id")).toBe(team.space);
      expect(op.id).toBe(teamId);
      if (op.action === "archive_preview")
        return Response.json({
          teamId,
          name: "甲组",
          activeBotCount: 2,
          linkedBotCount: 0,
          activeWorkflowCount: 1,
          openTaskStateCount: 0,
        });
      expect(op).toMatchObject({
        action: "archive",
        confirmName: team.name,
        expectedRevision: 3,
        expectedMemberRevision: 4,
      });
      return Response.json({
        archivedBotIds: ["b"],
        unlinkedBotIds: [],
        disabledWorkflows: 1,
        closedTaskStates: 0,
      });
    });
    workspace.data.admin = !owner;
    await render({ ...target, status: "ready" }, snapshot, undefined, "u", {
      ...personal,
      spaceId: "team",
      teamId,
      mode: "organization",
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(root.queryClient.getQueryState(["ai-organizations", "u", "team"])?.status).toBe(
          "success",
        ),
      );
      await flush();
    });
    const button = [...host.querySelectorAll<HTMLButtonElement>("aside button")].find(
      (el) => el.textContent === "解散 AI 组织",
    );
    expect(Boolean(button)).toBe(owner);
    if (!owner) {
      expect(actions).toEqual([]);
      return;
    }
    expect(host.querySelector("aside a[href*='ai-orgs']")?.getAttribute("href")).toBe(
      "/w/org/ai-orgs?team=" + teamId,
    );
    await clickButton(button!);
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(actions).toEqual(["archive_preview"]);
    const submit = [...dialog.querySelectorAll("button")].find(
      (el) => el.textContent === "确认解散组织",
    )!;
    expect(submit.disabled).toBe(true);
    const field = dialog.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        "另一组",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(submit.disabled).toBe(true);
    expect(actions).toEqual(["archive_preview"]);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        field,
        team.name,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await clickButton(submit);
    expect(actions).toEqual(["archive_preview", "archive"]);
    expect(host.querySelector("output")?.textContent).toBe("/w/workbench");
  },
);

it("offers roundtable discussion on an owned AI organization rail", async () => {
  const teamId = "43cfb7fa-2e63-4dd2-8e77-2b855d2180d5";
  vi.stubGlobal("fetch", async (input: Request | string) => {
    if (String(input).includes("ai-organizations"))
      return Response.json({
        templates: [],
        items: [
          {
            id: teamId,
            space: "team",
            leader: "b",
            name: "甲组",
            kind: "custom",
            charter: "协作",
            revision: 3,
            memberRevision: 4,
            members: [],
            pending: null,
          },
        ],
      });
    if (String(input).includes("/api/torchling/groups"))
      return Response.json({ items: [], invitations: [] });
    return Response.json({ models: [], selected: null });
  });
  await render({ ...target, status: "ready" }, snapshot, undefined, "u", {
    ...personal,
    spaceId: "team",
    teamId,
    mode: "organization",
  });
  await act(async () => {
    await vi.waitFor(() => expect(host.textContent).toContain("圆桌讨论"));
    await flush();
  });
  expect(host.textContent).not.toContain("历史群聊记录（只读）");
});

it("opens rail history and expands the selected group messages", async () => {
  const teamId = "43cfb7fa-2e63-4dd2-8e77-2b855d2180d5";
  vi.stubGlobal("fetch", async (input: Request | string) => {
    const path = String(input);
    if (path.includes("ai-organizations"))
      return Response.json({
        templates: [],
        items: [
          {
            id: teamId,
            space: "team",
            leader: "b",
            name: "甲组",
            kind: "custom",
            charter: "协作",
            revision: 3,
            memberRevision: 4,
            members: [],
            pending: null,
          },
        ],
      });
    if (path.includes("/api/torchling/groups/") && path.includes("/messages"))
      return Response.json({
        items: [{ messageId: "m1", author: { name: "进化官" }, body: "上周结论" }],
      });
    if (path.includes("/api/torchling/groups"))
      return Response.json({
        items: [{ groupId: "g1", name: "旧协作群", unread: 1, cursor: { readSeq: 3 } }],
        invitations: [],
      });
    return Response.json({ models: [], selected: null });
  });
  await render({ ...target, status: "ready" }, snapshot, undefined, "u", {
    ...personal,
    spaceId: "team",
    teamId,
    mode: "organization",
  });
  await vi.waitFor(() => expect(host.textContent).toContain("历史群聊记录（只读）"));
  await clickButton(
    [...host.querySelectorAll("button")].find(
      (button) => button.textContent === "历史群聊记录（只读）",
    )!,
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("旧协作群"));
  await clickButton(
    [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "旧协作群",
    )!,
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("上周结论"));
  expect(document.body.textContent).toContain("进化官");
});

it("mounts a single manage dialog when the mobile details drawer is open", async () => {
  await openPersonal();
  const trigger = host.querySelector<HTMLButtonElement>('[aria-label="打开工作台详情"]')!;
  await clickButton(trigger);
  const manage = [
    ...document.body.querySelectorAll<HTMLButtonElement>('[data-testid="bot-settings-button"]'),
  ].at(-1)!;
  await clickButton(manage);
  expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
});

it("hides archived conversation attachments in the workbench ledger", async () => {
  workspace.activeSpaceId = "home";
  root.queryClient.setQueryData(rosterKey, {
    uid: "u",
    personal: [personal],
    organizations: [],
    supervision: [],
  });
  root.queryClient.setQueryData(["torchling", "directory", "u"], workspace.data);
  vi.stubGlobal("fetch", async (url: Request | string) => {
    const href = typeof url === "string" ? url : url.url;
    if (href.includes("/insights/context")) {
      return Response.json({
        uid: "u",
        botId: "b",
        assignmentId: null,
        spaceId: "home",
        data: {
          conversationId: "t",
          archivedMessageIds: ["old"],
          topics: [],
          links: [],
        },
      });
    }
    if (href.includes("listSpace") || href.includes("/rpc/artifacts/listSpace")) {
      return Response.json({ json: { items: [] } });
    }
    return Response.json({ models: [], selected: null, json: { items: [] } });
  });
  const snap = {
    ...snapshot,
    messages: [
      {
        id: "live",
        threadId: "t",
        role: "user",
        blocks: [
          {
            kind: "file",
            artifactId: "keep",
            name: "现行合同.pdf",
            size: 12,
            mimeType: "application/pdf",
          },
        ],
      },
      {
        id: "old",
        threadId: "t",
        role: "user",
        blocks: [
          {
            kind: "file",
            artifactId: "gone",
            name: "已清空附件.pdf",
            size: 8,
            mimeType: "application/pdf",
          },
        ],
      },
    ],
  } as unknown as ThreadSnapshot;
  await render(readyHome, snap, undefined, "u", personal);
  await vi.waitFor(() => {
    expect(
      host.querySelector('aside [data-testid="workbench-ledger-card"]')?.textContent,
    ).toContain("现行合同.pdf");
  });
  expect(
    host.querySelector('aside [data-testid="workbench-ledger-card"]')?.textContent,
  ).not.toContain("已清空附件.pdf");
});

it("keeps the AI organization Bot rail minimal and shows voice, persona and memory only in one manage dialog", async () => {
  workspace.activeSpaceId = "team";
  const writes = vi.fn();
  vi.stubGlobal("fetch", async (url: Request | string) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    const path = new URL(url.url).pathname;
    writes(path);
    if (path.endsWith("/memory/list")) return Response.json({ json: [] });
    return Response.json({ json: {} });
  });
  const orgCard = {
    mode: "organization",
    spaceId: "team",
    botId: "b",
    name: "进化官",
    leader: true,
    assignmentId: null,
    teamId: "evo",
  } as Card;
  await render({ ...target, status: "ready" }, snapshot, undefined, "u", orgCard);
  expect(host.querySelector('aside [data-testid="bot-settings-button"]')?.textContent).toContain(
    "管理",
  );
  expect(host.querySelector('aside [data-testid="bot-voice-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-persona-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-memory-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="workbench-ledger-card"]')).toBeTruthy();
  expect(host.querySelector('aside [data-testid="workbench-routine-card"]')).toBeTruthy();
  const meta = [...host.querySelectorAll("aside dt")].map((node) => node.textContent);
  expect(meta).toEqual(["模型", "创建日期", "更新时间"]);
  await clickButton(
    host.querySelector<HTMLButtonElement>('aside [data-testid="bot-settings-button"]')!,
  );
  expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  expect(dialog.textContent).toContain("工作人设与对话声音");
  expect(dialog.querySelector('[data-testid="bot-voice-card"]')).toBeTruthy();
  expect(dialog.querySelector('[data-testid="bot-persona-card"]')).toBeTruthy();
  const memoryTab = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "长期记忆",
  )!;
  await clickButton(memoryTab);
  expect(dialog.querySelector('[data-testid="bot-memory-card"]')).toBeTruthy();
  const trigger = host.querySelector<HTMLButtonElement>('[aria-label="打开工作台详情"]')!;
  await clickButton(trigger);
  expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
  expect(writes.mock.calls.some(([path]) => String(path).includes("/update"))).toBe(false);
});

it("keeps an admin AI organization Bot manage dialog read-only", async () => {
  workspace.activeSpaceId = "team";
  workspace.data.admin = true;
  const writes = vi.fn();
  vi.stubGlobal("fetch", async (url: Request | string, init?: RequestInit) => {
    if (typeof url === "string") return Response.json({ models: [], selected: null });
    const path = new URL(url.url).pathname;
    if (init?.method && init.method !== "GET") writes(path, init.method);
    writes(path);
    if (path.endsWith("/memory/list")) return Response.json({ json: [] });
    return Response.json({ json: {} });
  });
  const orgCard = {
    mode: "organization",
    spaceId: "team",
    botId: "b",
    name: "进化官",
    leader: true,
    assignmentId: null,
    teamId: "evo",
  } as Card;
  await render({ ...target, status: "ready" }, snapshot, undefined, "u", orgCard);
  await clickButton(
    host.querySelector<HTMLButtonElement>('aside [data-testid="bot-settings-button"]')!,
  );
  expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  expect(dialog.textContent).toContain(
    "原地查看人设、对话声音、长期记忆、技能权限、批准记录与运行规范。",
  );
  expect(dialog.textContent).not.toContain(
    "原地管理人设、对话声音、长期记忆、技能权限、批准记录与运行规范。",
  );
  expect(dialog.textContent).not.toContain("仅作为你对这位同事的个人补充偏好生效");
  expect(dialog.querySelector("#bot-b-instructions, [id$='-instructions']")).toBeNull();
  const skillsTab = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "技能与权限",
  )!;
  await clickButton(skillsTab);
  expect(dialog.textContent).not.toContain("多 Bot 组织技能");
  expect(dialog.textContent).not.toContain("的应用权限");
  expect(dialog.textContent).not.toContain("工具级审批规则");
  expect(dialog.textContent).toContain("技能与权限沿用所属组织或管理员配置，当前仅支持查看。");
  expect(
    [...document.body.querySelectorAll("button")].some(
      (item) => item.textContent === "归档私人 Bot",
    ),
  ).toBe(false);
  expect(writes.mock.calls.some(([path]) => String(path).includes("/update"))).toBe(false);
  expect(
    writes.mock.calls.some(([, method]) => typeof method === "string" && method !== "GET"),
  ).toBe(false);
});

it("keeps the AI organization topic right rail authorized with Home thread identity", async () => {
  const bot = {
    id: "b",
    color: "gray",
    spaceId: "team",
    threadId: "t",
    name: "实例",
    description: "受限名片",
    instructions: "起草",
    updatedAt: "2026-12-14T00:00:00Z",
    createdAt: "2026-12-14T00:00:00Z",
  } as Bot;
  const topicSnapshot = {
    ...snapshot,
    threadId: "topic-1",
    messages: [{ threadId: "topic-1", role: "user", blocks: [{ kind: "text", text: "专题内容" }] }],
  } as unknown as ThreadSnapshot;
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <SpaceRpcProvider spaceId="team">
            <DeskContext.Provider value={null}>
              <WorkbenchDetails
                bot={bot}
                activeThreadId="topic-1"
                read={{ botId: "b", threadId: "topic-1", spaceId: "team", status: "ready" }}
                snapshot={topicSnapshot}
                peers={[bot]}
                openPeer={vi.fn()}
              />
            </DeskContext.Provider>
          </SpaceRpcProvider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(async () => {
    await flush();
  });
  const aside = host.querySelector("aside")!;
  expect(aside.textContent).not.toContain("无权查看");
  expect(aside.textContent).toContain("受限名片");
});
