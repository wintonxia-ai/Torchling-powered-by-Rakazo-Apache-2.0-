// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../lib/query/space-rpc";
import type { Directory } from "./directory";
import { Messages } from "./Messages";
import { Workbench } from "./workbench/desk";

let messageSpaces: Directory["spaces"] | undefined;
vi.mock("./workspace-context", () => ({
  useWorkspace: () => ({ data, activeSpaceId: space, messageSpaces, route: "messages" }),
  useWorkspaceOptional: () => ({ data, activeSpaceId: space, messageSpaces, route: "messages" }),
}));
vi.mock("../pages/shell/chat/EnterpriseModelPicker", () => ({ EnterpriseModelPicker: () => null }));
vi.mock("../pages/settings/EnterpriseStandardsSettings", () => ({
  BotEnterpriseStandard: () => null,
}));
vi.mock("../lib/models/reply-model", () => ({ useReplyProfile: () => ({ label: "测试" }) }));
vi.mock("../lib/calls/voice-consent", () => ({ promptDataConsent: vi.fn() }));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <div>{children}</div>,
}));

const data: Directory = {
  uid: "me",
  admin: false,
  people: [],
  bots: [],
  spaces: [{ id: "team", kind: "project", name: "项目" }],
  publicBots: [
    { id: "open", name: "在岗助手" },
    { id: "old", name: "协作小助手" },
    { id: "empty", name: "空会话助手" },
  ],
  posts: [{ id: "empty", applicant: "me", inactive: "retired" }],
};
const turn = {
  id: "1",
  text: "上个月的排期",
  answer: "归档方案",
  state: "done",
  createdAt: "2026-11-01T00:00:00Z",
};
let space: string | null;
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let hasHistory: boolean;
let projectHistory: boolean;
let activePublic: boolean;
let recentPeople: Directory["people"];
const request = vi.fn();
const inboxPath = "/api/torchling/groups/inbox";
const organization = { id: "ai-team", name: "终验组", kind: "ai-organization" as const };
const group = {
  groupId: "tlg_ai",
  name: "终验组 · 协作群",
  spaceId: organization.id,
  spaceName: organization.name,
  threadId: "tlt_ai",
  active: true,
  role: "owner",
  unread: 0,
  cursor: { readSeq: 0, muted: false, pinned: false },
};
let denied = false;
function Location() {
  return <output>{useLocation().search}</output>;
}
beforeEach(() => {
  data.uid = "me";
  data.spaces = [{ id: "team", kind: "project", name: "项目" }];
  denied = false;
  space = "team";
  messageSpaces = undefined;
  hasHistory = true;
  projectHistory = false;
  activePublic = false;
  recentPeople = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("min-width"),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  let invited = true;
  request.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === inboxPath) {
      if (denied) return Response.json({ code: "FORBIDDEN" }, { status: 403 });
      const items = data.uid === "me" && data.spaces.includes(organization) ? [group] : [];
      return Response.json({
        me: { id: data.uid },
        items,
        invitations:
          invited && items.length
            ? [
                {
                  inviteId: "invite",
                  groupName: "受邀群",
                  groupId: "tlg_new",
                  target: { id: "me" },
                  state: "pending",
                  inviter: { name: "同事" },
                  spaceId: organization.id,
                },
              ]
            : [],
      });
    }
    if (url === "/api/torchling/groups/invites/invite/decline") {
      invited = false;
      return Response.json({ ok: true });
    }
    if (url === "/api/torchling/groups/tlg_team")
      return Response.json({
        me: { id: "me" },
        space: data.spaces[0],
        group: { ...group, groupId: "tlg_team", spaceId: "team", name: "项目协作群" },
        permissions: { canSend: true },
        members: [],
        pending: [],
      });
    if (url.startsWith("/api/torchling/groups/tlg_team/messages"))
      return Response.json({ items: [], nextBeforeSeq: null });
    if (url === "/api/torchling/groups/tlg_ai")
      return Response.json({
        me: { id: "me" },
        space: organization,
        group,
        permissions: { canSend: true },
        members: [],
        pending: [],
      });
    if (url.startsWith("/api/torchling/groups/tlg_ai/messages"))
      return Response.json(
        init?.method === "POST"
          ? { messageId: "tlm_sent", seq: 1 }
          : { items: [], nextBeforeSeq: null },
      );
    const threadId = new URL(url, "https://test.example").searchParams.get("threadId");
    const path = url.replace("/api/v1/torchling/", "").split("?threadId=")[0]!;
    if (path === "file-spaces/overview")
      return Response.json({
        uid: "me",
        spaces: [
          {
            kind: "shared",
            bots: [
              { id: "open", status: "在岗" },
              { id: "old", status: "已卸任" },
              { id: "foreign", status: "已卸任" },
            ],
          },
          {
            kind: "project",
            bots: [
              { id: "pm", status: "在岗" },
              { id: "past", status: "已暂停" },
            ],
          },
        ],
      });
    if (path === "workbench")
      return Response.json({
        uid: "me",
        personal: [],
        organizations: [],
        supervision: [...data.publicBots, { id: "past", name: "上届项目岗" }].map((b) => ({
          mode: "supervision",
          assignmentId: b.id,
          botId: b.id,
          name: b.name,
          spaceId: "team",
          avatarSet: "rakazo",
          color: "blue",
          label: "岗位",
        })),
      });
    if (path === "bot-access/projects/team/bots")
      return Response.json({
        projectId: "team",
        bots: [
          { id: "pm", name: "项目在岗", projectId: "team" },
          { id: "past", name: "上届项目岗", projectId: "team", conversationId: "empty-thread" },
        ],
      });
    if (path === "/api/torchling/groups") return Response.json({ items: [], invitations: [] });
    if (path === "dialogues")
      return Response.json({
        uid: "me",
        items: recentPeople,
        prefs: ["old", "empty"].map((target) => ({ kind: "bot", target, pinned: true })),
      });
    if (path === "workbench/service-previews")
      return Response.json({
        uid: "me",
        spaceId: "team",
        items: hasHistory
          ? [
              {
                bot: projectHistory ? "past" : "old",
                projectId: projectHistory ? "team" : null,
                summary: "上次反馈",
                createdAt: turn.createdAt,
              },
            ]
          : [],
      });
    if (path.endsWith("?view=presence")) {
      const bot = path.split("/")[1];
      return Response.json({
        uid: "me",
        bot,
        hasHistory: bot === "old" && hasHistory,
        readOnlyReason: "retired",
      });
    }
    if (path.includes("?q="))
      return Response.json({
        uid: "me",
        items:
          path.includes("/old/") && hasHistory
            ? [{ messageId: "1", summary: "归档方案", createdAt: turn.createdAt }]
            : [],
      });
    if (path.endsWith("/files"))
      return Response.json({
        files: [{ id: "file", name: "旧排期.pdf", bytes: 200, createdAt: turn.createdAt }],
      });
    if (path === "company-bots/past/private-chat")
      return Response.json({
        canSend: true,
        canUpload: true,
        turns: [turn],
        guide: null,
        reviewer: false,
        representative: false,
      });
    if (
      path === "company-bots/pm/private-chat" ||
      (activePublic && path === "company-bots/open/private-chat")
    )
      return Response.json({
        canSend: true,
        canUpload: true,
        turns:
          threadId === "home"
            ? [turn]
            : threadId === "12345678-1234"
              ? [{ ...turn, text: "演示新方案" }]
              : [],
        topics: [{ id: "12345678-1234", title: "演示话题", updatedAt: turn.createdAt }],
        threadId,
        project: path === "company-bots/pm/private-chat",
        guide: {
          description: "协助推进本项目交付",
          color: "blue",
          avatarSet: "rakazo",
          responsibilities: "查询本项目微盘",
          collaboration: "",
          example: "",
          revision: 0,
          canEdit: false,
          canManageReaders: false,
        },
        reviewer: false,
        representative: false,
      });
    if (path.endsWith("private-chat"))
      return Response.json({
        canSend: false,
        canUpload: false,
        readOnly: true,
        readOnlyReason: "retired",
        turns: hasHistory ? [turn] : [],
        guide: { canEdit: false, color: "blue", avatarSet: "rakazo" },
        reviewer: false,
        representative: true,
      });
    throw Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", request);
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function start(path = "/w/messages") {
  await act(async () =>
    root.render(
      <QueryUserProvider value={data.uid}>
        <SpaceRpcProvider spaceId={space}>
          <MemoryRouter initialEntries={[path]}>
            <Location />
            {path === "/w/workbench" ? <Workbench renderChat={() => null} /> : <Messages />}
          </MemoryRouter>
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
}
const list = () => host.querySelector('aside[aria-label="会话"]')!;
const button = (text: string) =>
  [...list().querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const click = async (text: string) => act(async () => button(text).click());
async function ready(text: string) {
  await vi.waitFor(
    async () => {
      await act(flush);
      expect(host.textContent).toContain(text);
    },
    { timeout: 3000 },
  );
}
it("keeps group conversations outside service thread navigation", async () => {
  await start("/w/messages?group=tlg_team&spaceId=team");
  await vi.waitFor(async () => {
    await act(flush);
    expect(request.mock.calls.some(([url]) => String(url).includes("/tlg_team/messages"))).toBe(
      true,
    );
  });
  expect(host.querySelector('[data-testid="thread-tab-bar"]')).toBeNull();
});

it("hides private AI organization groups and invitations from the message inbox", async () => {
  data.spaces.push(organization);
  await start();
  await ready("在岗助手");
  expect(list().textContent).not.toContain(group.name);
  expect(list().textContent).not.toContain("受邀群");
  expect(list().textContent).not.toContain("我的 AI 进化组织 · 协作群");
  await click("群");
  expect(list().textContent).not.toContain(group.name);
  expect(host.textContent).not.toContain("加入项目或 AI 组织");
});

it.each(["account", "403"])(
  "hides prior groups and invitations immediately on %s",
  async (change) => {
    data.spaces.push(organization);
    await start();
    await ready("在岗助手");
    if (change === "403") {
      denied = true;
      await act(async () => {
        await root.queryClient.invalidateQueries({ queryKey: ["torchling", "groups-inbox", "me"] });
      });
    } else {
      data.uid = "another";
      await start();
    }
    await vi.waitFor(async () => {
      await act(flush);
      expect(list().textContent).not.toContain(group.name);
      expect(list().textContent).not.toContain("受邀群");
    });
  },
);

const fold = "已卸任会话（1）";
it("moves a pinned history below both lists, suppresses empty chats and preserves read-only files", async () => {
  await start();
  await ready(fold);
  expect(list().textContent).toContain("在岗助手");
  expect(list().textContent).not.toMatch(/空会话助手|协作小助手|上届项目岗/);
  expect(host.querySelector('[role="log"]')).toBeNull();
  await click("公共/项目 Bot");
  expect(list().textContent).toContain("项目在岗");
  expect(list().textContent).not.toMatch(/空会话助手|协作小助手|上届项目岗/);
  expect(button(fold).getAttribute("aria-expanded")).toBe("false");
  await click(fold);
  expect(button("协作小助手").querySelector('[data-slot="badge"]')?.textContent).toBe("已卸任");
  expect(button("协作小助手").querySelector('[title="已置顶"]')).toBeNull();
  await click("协作小助手");
  await ready("当前岗位已卸任，仅可查阅历史对话");
  expect(host.textContent).toContain(turn.text);
  expect(host.querySelector('[aria-label="私聊消息"]')).toBeNull();
  expect(host.textContent).not.toContain("置顶");
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "共享文件")!.click(),
  );
  await ready("旧排期.pdf");
  expect(host.textContent).not.toContain("发布文件");
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="发起会话"]')!.click());
  expect(list().textContent).not.toMatch(/协作小助手|已卸任/);
  await click("发起私聊");
  expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/助手|已卸任|项目岗/);
});
it.each(["team", null])(
  "finds retired message bodies and opens read-only history in scope %s",
  async (scope) => {
    space = scope;
    await start();
    await ready(fold);
    const input = list().querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        input,
        "归档",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await ready("归档方案");
    expect(button("协作小助手").textContent).toContain("已卸任");
    expect(list().textContent).not.toContain(fold);
    await click("协作小助手");
    await ready("当前岗位已卸任");
    expect(button(fold).getAttribute("aria-expanded")).toBe("true");
    if (!scope)
      for (const [, options] of request.mock.calls)
        expect(new Headers(options?.headers).has("x-rakazo-space-id")).toBe(false);
  },
);
it.each(["pm", "open"])(
  "switches %s service topics in Messages with separate home, new and history reads",
  async (bot) => {
    activePublic = bot === "open";
    await start("/w/messages?bot=" + bot + "&spaceId=team");
    await ready("上个月的排期");
    const bar = () => host.querySelector('[data-testid="thread-tab-bar"]')!;
    const location = () => new URLSearchParams(host.querySelector("output")!.textContent!);
    const press = async (test: string) =>
      act(async () =>
        bar()
          .querySelector<HTMLButtonElement>('[data-testid="thread-tab-' + test + '"]')!
          .click(),
      );
    expect(bar().textContent).toMatch(/主聊天.*新建.*历史/);
    expect(host.textContent).not.toContain("历史话题");
    await press("create");
    await ready("新会话");
    expect(location().get("threadId")).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}$/);
    expect(host.querySelector('[role="log"]')?.textContent).not.toContain("上个月的排期");
    await press("history");
    const history = document.querySelector('[data-testid="thread-tab-history-popover"]')!;
    await act(async () =>
      [...history.querySelectorAll("button")].find((b) => b.textContent === "演示话题")!.click(),
    );
    await ready("演示新方案");
    expect(location().get("threadId")).toBe("12345678-1234");
    await press("home");
    await ready("上个月的排期");
    expect(location().toString()).toBe("bot=" + bot + "&spaceId=team");
    expect(request.mock.calls.some(([url]) => String(url).includes("/rpc/threads/"))).toBe(false);
  },
);

it("opens a project assistant with BotAvatar and the 项目助手 badge", async () => {
  await start();
  await ready("在岗助手");
  await click("公共/项目 Bot");
  await ready("项目在岗");
  await click("项目在岗");
  await ready("项目助手");
  const badges = [...host.querySelectorAll('[data-slot="badge"]')].map((node) => node.textContent);
  expect(badges).toContain("项目助手");
  expect(badges).not.toContain("私聊");
  expect(host.querySelector('[data-testid="session-detail-name"]')?.textContent).toBe("项目在岗");
  const detail = host.querySelector('[aria-label="会话名片"]');
  expect(detail?.querySelector("img,svg")).toBeTruthy();
  expect(host.textContent).toContain("岗位介绍");
  expect(host.textContent).not.toContain("共享文件");
});
it("renders no archive row for pins and empty conversations alone", async () => {
  hasHistory = false;
  await start();
  await ready("项目在岗");
  expect(list().textContent).not.toMatch(/已卸任|空会话助手|协作小助手|上届项目岗/);
});
it("opens an authorized direct link even with no preview", async () => {
  hasHistory = false;
  await start("/w/messages?bot=old");
  await ready("当前岗位已卸任");
  await ready(fold);
  expect(button(fold).getAttribute("aria-expanded")).toBe("false");
  expect(list().textContent).not.toContain("协作小助手");
});
it("keeps retired project history read-only even on a legacy project chat response", async () => {
  projectHistory = true;
  await start();
  await ready(fold);
  expect(list().textContent).not.toContain("上届项目岗");
  await click(fold);
  await click("上届项目岗");
  await ready("当前岗位已卸任");
  expect(host.textContent).toContain(turn.text);
  expect(host.querySelector('[aria-label="私聊消息"]')).toBeNull();
});
it("removes an apparently active bot as soon as its history reports retirement", async () => {
  await start("/w/messages?bot=open");
  await ready("当前岗位已卸任");
  await ready("已卸任会话（2）");
  expect(list().textContent).not.toContain("在岗助手");
});
it("removes stale retired service assignments from workbench", async () => {
  await start("/w/workbench");
  await ready("在岗助手");
  expect(host.textContent).not.toMatch(/协作小助手|空会话助手|上届项目岗/);
});

it("opens the group name directly and cancels back to the same conversation", async () => {
  await start("/w/messages?bot=old&spaceId=team");
  await ready("上个月的排期");
  await act(async () =>
    list().querySelector<HTMLButtonElement>('[aria-label="发起会话"]')!.click(),
  );
  await click("创建群");
  const dialog = document.querySelector('[role="dialog"]')!;
  const input = dialog.querySelector('input[aria-label="群名称"]');
  expect(input).toBeTruthy();
  await vi.waitFor(() => expect(document.activeElement).toBe(input));
  expect(host.querySelector('[aria-label="群列表"]')).toBeNull();
  await act(async () =>
    [...dialog.querySelectorAll("button")].find((b) => b.textContent === "取消")!.click(),
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).toContain("上个月的排期");
  expect(
    request.mock.calls.some(
      ([path, init]) => path === "/api/torchling/groups" && init?.method === "POST",
    ),
  ).toBe(false);
});

it("focuses a colleague picker, excludes self, and cancels without changing the chat", async () => {
  data.people = [
    { id: "me", name: "我自己" },
    { id: "peer", name: "季宁" },
  ];
  try {
    await start("/w/messages?bot=old&spaceId=team");
    await ready("上个月的排期");
    await act(async () =>
      list().querySelector<HTMLButtonElement>('[aria-label="发起会话"]')!.click(),
    );
    await click("发起私聊");
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("选择私聊收件人");
    expect(dialog.textContent).toContain("季宁");
    expect(dialog.textContent).not.toContain("我自己");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(dialog.querySelector('input[aria-label="搜索同事"]')),
    );
    await act(async () =>
      [...dialog.querySelectorAll("button")].find((b) => b.textContent === "取消")!.click(),
    );
    expect(host.textContent).toContain("上个月的排期");
  } finally {
    data.people = [];
  }
});

it("uses only the directory's personal external identity and keeps the human as the private chat target", async () => {
  const privateBot = { id: "internal", name: "私人笔记助手", isMain: true };
  const externalBot = {
    id: "external",
    name: "联络助手",
    identityClass: "personal_external",
  } as const;
  data.bots = [privateBot];
  data.people = [
    { id: "peer", name: "季宁", externalBot },
    { id: "unbound", name: "文清", externalBot: null },
    { id: "other", name: "林南" },
  ];
  Object.assign(data.people[2]!, {
    externalBot: { ...privateBot, identityClass: "private_internal" },
  });
  recentPeople = [
    {
      id: "peer",
      name: "季宁",
      summary: "明天见",
      externalBot: { ...externalBot, name: "过期身份" },
    },
  ];
  try {
    await start("/w/messages?bot=old&spaceId=team");
    await ready("明天见");
    expect(button("季宁").textContent).toContain("对外身份 Bot「联络助手」");
    expect(list().textContent).not.toMatch(/私人笔记助手|过期身份/);
    expect(button("文清").textContent).not.toContain("对外身份");
    await act(async () =>
      list().querySelector<HTMLButtonElement>('[aria-label="发起会话"]')!.click(),
    );
    await click("发起私聊");
    const picker = document.querySelector('[role="dialog"]')!;
    expect(picker.textContent).not.toMatch(/私人笔记助手|过期身份|明天见/);
    const peer = [...picker.querySelectorAll("button")].find((node) =>
      node.textContent?.includes("季宁"),
    )!;
    expect(peer.textContent).toContain("对外身份 Bot「联络助手」");
    await act(async () => peer.click());
    const route = new URLSearchParams(host.querySelector("output")!.textContent!);
    expect(route.get("person")).toBe("peer");
    expect(route.has("bot")).toBe(false);
    expect(request.mock.calls.some(([url]) => String(url).includes("/external/"))).toBe(false);
  } finally {
    data.people = [];
    data.bots = [];
  }
});

it("opens the group dialog from the empty conversation panel", async () => {
  hasHistory = false;
  await start();
  await ready("发起群聊");
  const create = [...host.querySelectorAll("button")].find((b) => b.textContent === "发起群聊");
  await act(async () => create!.click());
  expect(document.querySelector('[role="dialog"] input[aria-label="群名称"]')).toBeTruthy();
});
it("keeps the collaboration hint when no group space is available", async () => {
  hasHistory = false;
  space = null;
  await start();
  await ready("发起群聊");
  expect(host.textContent).not.toContain("暂无可用的协作空间");
  const create = [...host.querySelectorAll("button")].find((b) => b.textContent === "发起群聊");
  await act(async () => create!.click());
  await ready("暂无可用的协作空间");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("R2-D-MOB-03 guards SpaceSwitcher trigger and popup width against 390px viewport clipping", async () => {
  messageSpaces = [
    {
      id: "team",
      kind: "project",
      name: "华东区域企业研发与智能交付中心超长协作空间名称",
    },
    { id: "company", kind: "shared", name: "企业工作空间" },
  ];
  await start();
  await ready("在岗助手");
  await click("公共/项目 Bot");

  const trigger = host.querySelector<HTMLElement>('[role="combobox"][aria-label="所在空间"]')!;
  expect(trigger).toBeTruthy();
  const wrapper = trigger.parentElement!;
  expect(wrapper.className).toContain("min-w-0");
  expect(wrapper.className).toContain("gap-2");
  expect(wrapper.querySelector("span")?.className).toContain("shrink-0");

  expect(trigger.className).toContain("min-w-0");
  expect(trigger.className).toContain("overflow-hidden");
  expect(trigger.className).toContain("flex-1");
  expect(trigger.className).toContain("max-w-48");

  const value = trigger.querySelector<HTMLElement>('[data-slot="select-value"]')!;
  expect(value.className).toContain("min-w-0");
  expect(value.className).toContain("truncate");

  await act(async () => trigger.click());
  const popup = document.querySelector<HTMLElement>('[data-slot="select-content"]')!;
  expect(popup).toBeTruthy();
  expect(popup.className).toContain("max-w-[min(var(--available-width),calc(100vw-1.5rem))]");
});
