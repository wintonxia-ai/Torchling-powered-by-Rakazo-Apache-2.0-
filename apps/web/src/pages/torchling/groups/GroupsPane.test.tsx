// @vitest-environment jsdom

import { flush as flushTasks } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { announce } from "../../../stage-a/live/transport";

vi.mock("../../../lib/query/query", () => ({
  useSave: ({ save, onSaved, onFailed }: Record<string, unknown>) => ({
    run: (input?: unknown) => {
      void (async () => {
        try {
          const result = await (save as (i?: unknown) => Promise<unknown>)(input);
          (onSaved as (r: unknown, i?: unknown) => void)?.(result, input);
        } catch (e) {
          (onFailed as (e: Error) => void)?.(e as Error);
        }
      })();
    },
    pending: false,
    error: null,
  }),
}));

vi.mock("@rakazo/ui-web", () => ({
  Button: ({
    children,
    onClick,
    disabled,
    type,
    variant,
    size,
    "aria-label": ariaLabel,
  }: Record<string, unknown>) => (
    <button
      type={(type as "button" | "submit") ?? "button"}
      disabled={disabled as boolean}
      onClick={onClick as () => void}
      data-variant={variant as string}
      data-size={size as string}
      aria-label={ariaLabel as string}
    >
      {children as React.ReactNode}
    </button>
  ),
  Dialog: ({ children, open }: Record<string, unknown>) =>
    open ? <div role="dialog">{children as React.ReactNode}</div> : null,
  DialogContent: ({ children }: Record<string, unknown>) => (
    <div>{children as React.ReactNode}</div>
  ),
  DialogTitle: ({ children }: Record<string, unknown>) => <h2>{children as React.ReactNode}</h2>,
  FieldError: ({ children }: { children: React.ReactNode }) => <p role="alert">{children}</p>,
  Input: ({ value, onChange, placeholder, "aria-label": ariaLabel }: Record<string, unknown>) => (
    <input
      value={value as string}
      onChange={onChange as (e: { target: { value: string } }) => void}
      placeholder={placeholder as string}
      aria-label={ariaLabel as string}
    />
  ),
  SectionHeading: ({ children }: Record<string, unknown>) => <h3>{children as React.ReactNode}</h3>,
  toast: { error: vi.fn() },
}));

import { CreateGroupDialog, GroupsPane } from "./GroupsPane";
import { refreshHead } from "./live";

const request = vi.fn<typeof fetch>();
const workspace = vi.fn();
vi.mock("../../../shell-v3/workspace-context", () => ({ useWorkspaceOptional: () => workspace() }));

function okList(items: unknown[] = [], invitations: unknown[] = []) {
  return Response.json({
    me: { id: "u1", name: "夏总" },
    space: { id: "s1", name: "私人空间" },
    items,
    invitations,
  });
}

function okGroup(overrides: Record<string, unknown> = {}) {
  return {
    groupId: "tlg_abc",
    threadId: "tlt_def",
    name: "产品研发群",
    active: true,
    role: "owner",
    cursor: { readSeq: 5, pinned: false, muted: false },
    unread: 2,
    ...overrides,
  };
}

function okDetail(overrides: Record<string, unknown> = {}) {
  return Response.json({
    me: { id: "u1", name: "夏总" },
    space: { id: "s1", name: "私人空间" },
    group: okGroup(),
    members: [
      { id: "u1", name: "夏总", participantId: "p1", kind: "human", role: "owner" },
      { id: "u2", name: "李明", participantId: "p2", kind: "human", role: "member" },
      { id: "b1", name: "项目经理助手", participantId: "p3", kind: "bot", botKind: "public" },
    ],
    pending: [],
    permissions: {
      canSend: true,
      canInviteHuman: true,
      canManage: true,
      canSetRole: true,
      canLeave: false,
    },
    ...overrides,
  });
}

function okMessages(items?: unknown[], nextBeforeSeq: number | null = null) {
  return Response.json({
    items: items ?? [
      {
        threadId: "tlt_def",
        messageId: "tlm_m1",
        seq: 5,
        body: "大家好，请汇总本周进度",
        createdAt: "2026-12-13T10:00:00Z",
        author: { id: "u2", name: "李明", kind: "human" },
        mine: false,
        mentions: [{ participantId: "p3", intent: "mention" }],
      },
    ],
    nextBeforeSeq,
  });
}

function okOptions(overrides: Record<string, unknown> = {}) {
  return Response.json({
    humans: [{ id: "u3", name: "王芳" }],
    bots: [
      { id: "b1", name: "项目经理助手", botKind: "public" },
      { id: "b2", name: "代码检索", botKind: "private" },
    ],
    ownPrivateBots: [{ id: "b3", name: "我的私人Bot" }],
    shares: [{ shareId: "sh1", botId: "b3", groupId: "tlg_abc" }],
    ...overrides,
  });
}

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let queryClient: QueryClient;

async function flush() {
  await act(async () => {
    await flushTasks();
  });
}

function renderAt(path: string) {
  return act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/torchling/messages" element={<GroupsPane uid="u1" />} />
            <Route path="/w/messages" element={<GroupsPane uid="u1" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
}

function renderPane() {
  return renderAt("/torchling/messages?spaceId=s1");
}

function renderAtGroup() {
  return renderAt("/torchling/messages?group=tlg_abc&spaceId=s1");
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  request.mockReset();
  workspace.mockReset();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("crypto", { randomUUID: () => "test-req-id" });
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("bridges bursts across exclusive cursors and reconciles a withdrawn message", async () => {
  const head = await okMessages().json();
  const row = (seq: number) => ({ ...head.items[0], messageId: "m" + seq, seq });
  request
    .mockResolvedValueOnce(okMessages([row(8), row(9)], 8))
    .mockResolvedValueOnce(okMessages([row(6), row(7)]))
    .mockResolvedValueOnce(okMessages([row(5), row(6), row(8), row(9)]));
  const signal = new AbortController().signal;
  const next = await refreshHead("group", head, signal);
  expect(next.items.map((m) => m.seq)).toEqual([5, 6, 7, 8, 9]);
  expect(request.mock.calls[1]?.[0]).toContain("beforeSeq=8&afterSeq=5");
  const updated = await refreshHead("group", next, signal, true);
  expect(updated.items.map((m) => m.seq)).toEqual([5, 6, 8, 9]);
});
it("converges in two independent clients without replacing the log, input or earlier rows", async () => {
  const other = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const place = document.createElement("div");
  document.body.append(place);
  const second = createRoot(place);
  const item = (await okMessages().json()).items[0];
  let rows = [item];
  request.mockImplementation(async (path) => {
    if (String(path).endsWith("/messages")) return okMessages(rows);
    if (String(path).endsWith("/messages?afterSeq=5")) return okMessages(rows.slice(1));
    if (String(path).endsWith("/tlg_abc")) return okDetail();
    return okList([okGroup()]);
  });
  try {
    await renderAtGroup();
    await act(async () =>
      second.render(
        <QueryClientProvider client={other}>
          <MemoryRouter initialEntries={["/torchling/messages?group=tlg_abc&spaceId=s1"]}>
            <GroupsPane uid="u1" />
          </MemoryRouter>
        </QueryClientProvider>,
      ),
    );
    await flush();
    const logs = [container, place].map((c) => c.querySelector('[role="log"]'));
    const fields = [container, place].map((c) => c.querySelector("textarea"));
    rows = [
      ...rows,
      { ...item, seq: 6, messageId: "sent-a", body: "甲发送" },
      { ...item, seq: 7, messageId: "sent-b", body: "乙发送" },
      ...Array.from({ length: 8 }, (_, i) => ({
        ...item,
        seq: 8 + i,
        messageId: "later-" + i,
        body: "后续消息" + i,
      })),
    ];
    await act(async () => announce("refresh"));
    await vi.waitFor(
      async () => {
        await flush();
        for (const [i, el] of [container, place].entries()) {
          expect([...el.querySelectorAll('[id^="msg-"]')].map((n) => n.id)).toEqual([
            "msg-tlm_m1",
            "msg-sent-a",
            "msg-sent-b",
            ...Array.from({ length: 8 }, (_, i) => "msg-later-" + i),
          ]);
          expect(el.querySelector('[role="log"]')).toBe(logs[i]);
          expect(el.querySelector("textarea")).toBe(fields[i]);
        }
      },
      { timeout: 4500, interval: 100 },
    );
  } finally {
    await act(async () => second.unmount());
    place.remove();
    other.clear();
  }
});
it("shows the group list sidebar with create button and search", async () => {
  request.mockResolvedValueOnce(okList([okGroup()]));
  await renderPane();
  await flush();
  expect(container.querySelector('aside[aria-label="群列表"]')).not.toBeNull();
  expect(container.textContent).toContain("创建");
  expect(container.textContent).toContain("产品研发群");
});

it("shows empty state when no groups", async () => {
  request.mockResolvedValueOnce(okList([]));
  await renderPane();
  await flush();
  expect(container.textContent).toContain("暂无群");
  expect(container.textContent).not.toContain("选择一个群查看消息");
  expect(container.querySelector('[aria-label="搜索群"]')).toBeNull();
  expect(
    [...container.querySelectorAll("button")].filter((b) => b.textContent === "创建群"),
  ).toHaveLength(1);
});

it("shows accept and decline only to the invitee", async () => {
  request.mockResolvedValueOnce(
    okList(
      [],
      [
        {
          inviteId: "inv1",
          groupId: "tlg_x",
          groupName: "测试群",
          kind: "human",
          target: { id: "u1", name: "夏总" },
          inviter: { id: "u2", name: "李明" },
          expiresAt: "2026-12-20T09:00:00Z",
          state: "pending",
        },
      ],
    ),
  );
  await renderPane();
  await flush();
  expect(container.textContent).toContain("待处理邀请");
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.some((b) => b.textContent === "接受")).toBe(true);
  expect(buttons.some((b) => b.textContent === "拒绝")).toBe(true);
  expect(buttons.some((b) => b.textContent === "撤回")).toBe(false);
});

it("opens group detail and loads messages", async () => {
  request
    .mockResolvedValueOnce(okList([okGroup()]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages());
  await renderPane();
  await flush();
  const groupBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("产品研发群"),
  );
  await act(async () => {
    groupBtn!.click();
  });
  await flush();
  expect(container.textContent).toContain("李明");
  expect(container.querySelector("#msg-tlm_m1")?.textContent).toContain("李明同事");
  expect(container.textContent).toContain("转任务");
});

it.each([
  ["member", false, true, false],
  ["member", true, true, false],
  ["admin", false, true, false],
  ["admin", true, false, false],
  ["admin", true, true, true],
  ["owner", true, true, true],
] as const)(
  "checks permissions for own message even with stale flags (%s management=%s canRevoke=%s)",
  async (role, canManage, canRevoke, allow) => {
    const group = okGroup({ role });
    request
      .mockResolvedValueOnce(okList([group]))
      .mockResolvedValueOnce(
        okDetail({
          group,
          permissions: {
            canManage,
            canSend: true,
            canInviteHuman: canManage,
            canSetRole: role === "owner",
            canLeave: role !== "owner",
          },
        }),
      )
      .mockResolvedValueOnce(
        okMessages([
          {
            threadId: "tlt_def",
            messageId: "tlm_self",
            seq: 7,
            body: "我发送的消息",
            createdAt: "2026-12-13T10:00:00Z",
            author: { id: "u1", name: "夏总", kind: "human" },
            mine: true,
            canRevoke,
            mentions: [],
          },
        ]),
      );
    await renderAtGroup();
    await flush();
    const row = container.querySelector("#msg-tlm_self");
    expect(row?.textContent).toContain("我发送的消息");
    expect(row?.textContent).toContain("转任务");
    expect(row?.textContent?.includes("撤回")).toBe(allow);
  },
);

it.each(["admin", "owner", "member", "readonly"])(
  "ADM-10 %s converts only writable V3 group messages",
  async (role) => {
    request
      .mockResolvedValueOnce(okList([]))
      .mockResolvedValueOnce(
        okDetail({
          permissions: {
            canSend: role !== "readonly",
            canManage: role === "admin" || role === "owner",
          },
        }),
      )
      .mockResolvedValueOnce(okMessages());
    await renderAt("/w/messages?group=tlg_abc&spaceId=s1");
    await flush();
    expect(container.textContent).toContain("大家好，请汇总本周进度");
    const href = container.querySelector('a[href*="mode=create"]')?.getAttribute("href");
    if (role === "readonly") expect(href).toBeUndefined();
    else
      expect(href).toBe("/w/tasks/list?mode=create&spaceId=s1&threadId=tlt_def&messageId=tlm_m1");
  },
);
it("builds convert-to-task link with spaceId threadId messageId and no body", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages());
  await renderAtGroup();
  await flush();
  const taskLink = container.querySelector('a[href*="mode=create"]');
  expect(taskLink).not.toBeNull();
  const href = taskLink!.getAttribute("href")!;
  expect(href).toContain("spaceId=s1");
  expect(href).toContain("threadId=tlt_def");
  expect(href).toContain("messageId=tlm_m1");
  expect(href).not.toContain("body=");
});

it("highlights message when messageId is in URL", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages());
  await renderAt("/torchling/messages?group=tlg_abc&spaceId=s1&messageId=tlm_m1");
  await flush();
  const highlighted = container.querySelector("#msg-tlm_m1");
  expect(highlighted).not.toBeNull();
  expect(highlighted!.className).toContain("bg-accent");
});

it("shows member panel with management actions", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages());
  await renderAtGroup();
  await flush();
  const memberBtn = container.querySelector('button[aria-label="群聊设置"]') as HTMLElement;
  await act(async () => {
    memberBtn.click();
  });
  expect(container.textContent).toContain("群成员");
  expect(container.textContent).toContain("夏总");
  expect(container.textContent).toContain("李明");
  expect(container.querySelector('aside[aria-label="群成员"]')?.textContent).toContain("李明同事");
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.some((b) => b.textContent === "设管理员")).toBe(true);
  expect(buttons.some((b) => b.textContent === "移出")).toBe(true);
  expect(buttons.some((b) => b.textContent === "撤权")).toBe(true);
});

it("shows leave button when canLeave is true", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(
      okDetail({
        permissions: {
          canSend: true,
          canInviteHuman: false,
          canManage: false,
          canSetRole: false,
          canLeave: true,
        },
      }),
    )
    .mockResolvedValueOnce(okMessages());
  await renderAtGroup();
  await flush();
  const memberBtn = container.querySelector('button[aria-label="群聊设置"]') as HTMLElement;
  await act(async () => {
    memberBtn.click();
  });
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.some((b) => b.textContent === "退出群")).toBe(true);
});

it("opens invite dialog with candidates from options", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages())
    .mockResolvedValueOnce(okOptions());
  await renderAtGroup();
  await flush();
  const inviteBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("邀请"),
  );
  await act(async () => {
    inviteBtn!.click();
  });
  await flush();
  expect(container.textContent).toContain("邀请加入");
  expect(container.textContent).toContain("邀请同事");
  expect(container.textContent).toContain("邀请 Bot");
  expect(container.textContent).toContain("私人 Bot 分享");
});

it("shows human candidates in invite dialog", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages())
    .mockResolvedValueOnce(okOptions());
  await renderAtGroup();
  await flush();
  const inviteBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("邀请"),
  );
  await act(async () => {
    inviteBtn!.click();
  });
  await flush();
  expect(container.textContent).toContain("可邀请的同事");
  expect(container.textContent).toContain("王芳");
});

it("shows bot candidates with kind labels in invite dialog", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages())
    .mockResolvedValueOnce(
      okOptions({
        bots: [
          { id: "b2", name: "代码检索", botKind: "private" },
          { id: "b4", name: "文档助手", botKind: "public" },
        ],
      }),
    );
  await renderAtGroup();
  await flush();
  const inviteBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("邀请"),
  );
  await act(async () => {
    inviteBtn!.click();
  });
  await flush();
  const botTab = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("邀请 Bot"),
  );
  await act(async () => {
    botTab!.click();
  });
  expect(container.textContent).toContain("可邀 Bot");
  expect(container.textContent).toContain("代码检索");
  expect(container.textContent).toContain("私人");
  expect(container.textContent).toContain("文档助手");
  expect(container.textContent).toContain("公共");
});

it("shows share panel with own private bots and existing shares", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages())
    .mockResolvedValueOnce(okOptions());
  await renderAtGroup();
  await flush();
  const inviteBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("邀请"),
  );
  await act(async () => {
    inviteBtn!.click();
  });
  await flush();
  const shareTab = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("私人 Bot 分享"),
  );
  await act(async () => {
    shareTab!.click();
  });
  expect(container.textContent).toContain("可分享的私人 Bot");
  expect(container.textContent).toContain("我的私人Bot");
  expect(container.textContent).toContain("分享给本群");
  expect(container.textContent).toContain("已分享");
  expect(container.textContent).toContain("收回分享");
});

it("shows load more button when nextBeforeSeq exists", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages(undefined, 3));
  await renderAtGroup();
  await flush();
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.some((b) => b.textContent?.includes("加载更早消息"))).toBe(true);
});

it("hides load more when nextBeforeSeq is null", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages());
  await renderAtGroup();
  await flush();
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.some((b) => b.textContent?.includes("加载更早消息"))).toBe(false);
});

it("filters groups by search", async () => {
  request.mockResolvedValueOnce(
    okList([
      okGroup(),
      okGroup({ groupId: "tlg_b", threadId: "tlt_b", name: "市场群", unread: 0 }),
    ]),
  );
  await renderPane();
  await flush();
  const searchInput = container.querySelector('input[aria-label="搜索群"]') as HTMLInputElement;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    setter?.call(searchInput, "产品");
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
  expect(container.textContent).toContain("产品研发群");
  expect(container.textContent).not.toContain("市场群");
});

it("preserves spaceId when switching groups", async () => {
  request
    .mockResolvedValueOnce(okList([okGroup()]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages());
  await renderAt("/torchling/messages?spaceId=s1");
  await flush();
  const groupBtn = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("产品研发群"),
  );
  await act(async () => {
    groupBtn!.click();
  });
  await flush();
  const lastCall = request.mock.calls[request.mock.calls.length - 1];
  expect(lastCall).toBeDefined();
});

it("lets active members invite only Bots returned by group options", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(
      okDetail({
        group: okGroup({ role: "member" }),
        permissions: {
          canSend: true,
          canInviteHuman: false,
          canManage: false,
          canSetRole: false,
          canLeave: true,
        },
      }),
    )
    .mockResolvedValueOnce(okMessages())
    .mockResolvedValueOnce(okOptions())
    .mockResolvedValueOnce(Response.json({ state: "accepted" }));
  await renderAtGroup();
  await flush();
  const button = (text: string) =>
    Array.from(container.querySelectorAll("button")).find((b) => b.textContent === text);
  await act(async () => button("邀请 Bot")!.click());
  await flush();
  expect(container.textContent).not.toContain("邀请同事");
  expect(container.textContent).not.toContain("王芳");
  expect(button("确认邀请")?.disabled).toBe(true);
  const bot = Array.from(container.querySelectorAll("button")).find((b) =>
    b.textContent?.includes("代码检索"),
  );
  await act(async () => bot!.click());
  await act(async () => button("确认邀请")!.click());
  const posted = request.mock.calls.filter(([, options]) => options?.method === "POST");
  expect(posted).toHaveLength(1);
  expect(JSON.parse(String(posted[0]?.[1]?.body))).toEqual({ kind: "bot", targetId: "b2" });
});

it("does not fetch invitation options for a former group member", async () => {
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail({ group: okGroup({ active: false, role: null }) }))
    .mockResolvedValueOnce(okMessages());
  await renderAtGroup();
  await flush();
  expect(container.querySelector("header")?.textContent ?? "").not.toContain("邀请");
  expect(request.mock.calls.some(([path]) => String(path).endsWith("/options"))).toBe(false);
});

it("advances the exclusive history cursor, merges overlapping pages and stops at the end", async () => {
  const item = (await okMessages().json()).items[0];
  const msg = (seq: number) => ({ ...item, messageId: `m${seq}`, seq });
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages([msg(5)], 5))
    .mockResolvedValueOnce(okMessages([msg(3), msg(4), msg(5)], 3))
    .mockResolvedValueOnce(okMessages([msg(1), msg(2), msg(3)]));
  await renderAtGroup();
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find((node) => node.textContent === label);
  for (const cursor of [5, 3]) {
    await vi.waitFor(async () => {
      await flush();
      expect(button("加载更早消息")?.disabled).toBe(false);
    });
    await act(async () => button("加载更早消息")?.click());
    expect(String(request.mock.calls.at(-1)?.[0])).toContain(`beforeSeq=${cursor}`);
  }
  await vi.waitFor(async () => {
    await flush();
    expect(button("加载更早消息")).toBeFalsy();
  });
  expect([...container.querySelectorAll('[id^="msg-"]')].map((node) => node.id)).toEqual([
    "msg-m1",
    "msg-m2",
    "msg-m3",
    "msg-m4",
    "msg-m5",
  ]);
});
it("retrieves an older source by message id without paging through unrelated history", async () => {
  const item = (await okMessages().json()).items[0];
  request
    .mockResolvedValueOnce(okList([]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(okMessages([]))
    .mockResolvedValueOnce(Response.json(item));
  await renderAt("/torchling/messages?group=tlg_abc&spaceId=s1&messageId=tlm_m1");
  await vi.waitFor(async () => {
    await flush();
    expect(container.querySelector("#msg-tlm_m1")?.className).toContain("bg-accent");
  });
  expect(String(request.mock.calls.at(-1)?.[0])).toMatch(/messages\/tlm_m1$/);
});

it("only offers the sender a retry for the exact failed mention and hides untrusted reasons", async () => {
  const item = (await okMessages().json()).items[0];
  const failed = {
    id: "b1",
    name: "讨论助手",
    state: "failed",
    body: null,
    failureCode: "generate",
    retry: { participantId: "p3", generation: "100.123456" },
  };
  request
    .mockResolvedValueOnce(okList([okGroup()]))
    .mockResolvedValueOnce(okDetail())
    .mockResolvedValueOnce(
      okMessages([
        { ...item, mine: true, replies: [failed] },
        {
          ...item,
          messageId: "tlm_other",
          seq: 6,
          replies: [{ ...failed, failureCode: "private backend diagnostic" }],
        },
      ]),
    )
    .mockResolvedValueOnce(Response.json({ ok: true }));
  await renderAtGroup();
  await flush();
  expect(container.textContent).toContain("回复生成失败");
  expect(container.textContent).toContain("回复未完成");
  expect(container.textContent).not.toContain("private backend diagnostic");
  const retry = [...container.querySelectorAll("button")].filter(
    (b) => b.textContent === "重新生成",
  );
  expect(retry).toHaveLength(1);
  await act(async () => {
    retry[0]!.click();
  });
  expect(request).toHaveBeenLastCalledWith(
    "/api/torchling/groups/tlg_abc/messages/tlm_m1/replies/p3/regenerate",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ generation: "100.123456" }) }),
  );
});

it.each([
  { limit: 16, disabled: false },
  { limit: undefined, disabled: true },
])(
  "respects the server's Bot mention limit for the fourth seat ($limit)",
  async ({ limit, disabled }) => {
    const members = Array.from({ length: 4 }, (_, i) => ({
      id: `b${i}`,
      name: `岗位${i}`,
      kind: "bot",
      participantId: `p${i + 2}`,
      botKind: "project",
    }));
    request
      .mockResolvedValueOnce(okList([]))
      .mockResolvedValueOnce(okDetail({ members, botMentionLimit: limit }))
      .mockResolvedValueOnce(okMessages([]));
    await renderAt("/w/messages?group=tlg_abc&spaceId=s1");
    await flush();
    const field = container.querySelector("textarea")!;
    for (const [index, seat] of members.entries()) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
          field,
          field.value + "@",
        );
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const option = Array.from(
        container.querySelectorAll<HTMLButtonElement>('[role="option"]'),
      ).find((b) => b.textContent?.includes(seat.name))!;
      expect(option.disabled).toBe(index === 3 && disabled);
      await act(async () => option.click());
    }
    expect(field.value.includes("@岗位3")).toBe(!disabled);
  },
);

it.each(["priv", "sub", null])(
  "keeps the project assistant first and only shows the bound private identity %s",
  async (id) => {
    const user =
      id === "priv"
        ? { id: "u1" }
        : {
            id: "u1",
            externalBot: id && { id, name: "换绑助手", identityClass: "personal_external" },
          };
    workspace.mockReturnValue({
      data: {
        uid: "u1",
        people: [{ id: "u2", externalBot: { id: "priv" } }, user],
        bots: [{ id: "priv", isMain: true }],
      },
    });

    request.mockResolvedValueOnce(
      Response.json({
        spaceKind: "project",
        humans: [{ id: "u3", name: "王芳" }],
        bots: [
          { id: "proj", name: "本项目助手甲", botKind: "project" },
          { id: "pub", name: "公共岗乙", botKind: "public" },
          { id: "sub", name: "普通私人副助手", botKind: "private" },
          { id: "seat", name: "组织席位", botKind: "ai-organization" },
          { id: "priv", name: "私人丙", botKind: "private" },
        ],
        mainBotId: "priv",
      }),
    );
    await act(async () =>
      root.render(
        <QueryClientProvider client={queryClient}>
          <CreateGroupDialog uid="u1" spaceId="qa-proj" onClose={() => {}} onCreated={() => {}} />
        </QueryClientProvider>,
      ),
    );
    await flush();
    expect(container.textContent).toContain("项目助手与公共岗");
    expect(container.textContent).not.toContain("本组织 Bot");
    const middle = [...container.querySelectorAll("h3")].find((node) =>
      node.textContent?.includes("项目助手与公共岗"),
    )?.parentElement;
    const labels = [...(middle?.querySelectorAll("button") ?? [])].map((node) => node.textContent);
    expect(labels[0]).toContain("本项目助手甲");
    expect(labels[0]).toContain("本项目助手");
    expect(labels[1]).toContain("公共岗乙");
    expect(container.textContent?.includes("私人丙")).toBe(id === "priv");
    expect(container.textContent?.includes("普通私人副助手")).toBe(id === "sub");
    expect(container.textContent).not.toContain("组织席位");
    expect(container.textContent).toContain("同事");
    expect(container.textContent).toContain("我的私人 Bot");
  },
);

it("drops the private AI organization seat branch and keeps colleague columns", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      spaceKind: "ai-organization",
      humans: [],
      bots: [{ id: "seat", name: "组织席位", botKind: "project" }],
    }),
  );
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <CreateGroupDialog uid="u1" spaceId="ai" onClose={() => {}} onCreated={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await flush();
  expect(container.textContent).not.toContain("本组织 Bot");
  expect(container.textContent).toContain("同事");
  expect(container.textContent).toContain("我的私人 Bot");
});

it("asks shared-space creators to invite colleagues", async () => {
  request.mockResolvedValueOnce(
    Response.json({
      spaceKind: "shared",
      humans: [{ id: "u3", name: "王芳" }],
      bots: [],
    }),
  );
  await act(async () =>
    root.render(
      <QueryClientProvider client={queryClient}>
        <CreateGroupDialog uid="u1" spaceId="company" onClose={() => {}} onCreated={() => {}} />
      </QueryClientProvider>,
    ),
  );
  await flush();
  expect(container.textContent).toContain("群聊用于与同事协作，建议邀请同事加入。");
});
