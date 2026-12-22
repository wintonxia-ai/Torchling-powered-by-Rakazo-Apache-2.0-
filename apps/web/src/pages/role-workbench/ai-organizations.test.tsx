// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { toast } from "@rakazo/ui-web";
import type { ComponentProps, ReactNode } from "react";
import { act, useContext } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { Organization } from "../../shell-v3/Organization";
import { WorkbenchChatArea } from "../../shell-v3/workbench/chat-area";
import { OrgNavigation } from "../torchling/org/Navigation";
import { AiOrganizations } from "./ai-organizations";

let admin = false;
vi.mock("../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: { admin, uid: "employee", spaces: [{ id: "home", kind: "private" }] },
    refreshDirectory: refreshSpaces,
  }),
}));
vi.mock("../../shell-v3/Embedded", () => ({
  Embedded: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ModuleTabs: () => null,
  useWorkspaceBots: () => [],
}));
vi.mock("../../shell-v3/OrganizationStructure", () => ({
  OrganizationStructure: function Structure() {
    const nav = useContext(OrgNavigation);
    return nav.tab === "ai-orgs" ? nav.tools?.("ai-orgs", {} as never) : <p>只读树</p>;
  },
}));
vi.mock("../../components/bot-templates/bot-templates-dialog", () => ({
  BotTemplatesPanel: () => null,
}));
vi.mock("../auth/AppointmentsPage", () => ({ AppointmentsPage: () => null }));
vi.mock("../auth/ProjectDecisionPage", () => ({ ProjectDecisionPage: () => null }));
vi.mock("./role-workbench-panel", () => ({ RoleWorkbenchPanel: () => null }));
vi.mock("../shell/chat/chat-column", () => ({
  ChatColumn: ({ composer }: { composer: ReactNode }) => <div>{composer}</div>,
}));
vi.mock("../shell/chat/chat-header", () => ({ ChatHeader: () => null }));
vi.mock("../shell/chat/CompanyPrivateChat", () => ({ CompanyPrivateChat: () => null }));
vi.mock("../shell/chat/transcript", () => ({ Transcript: () => null }));
vi.mock("../shell/composer/chat-composer-area", () => ({ ChatComposerArea: () => null }));
vi.mock("../../shell-v3/Slot", () => ({ Slot: () => null }));
const id = "50000000-0000-4000-8000-000000000001";
const change = "50000000-0000-4000-8000-000000000002";
const templates = [
  { id: "BOT-002", name: "项目经理", role: "管理", skills: [], workflow: [] },
  { id: "BOT-005", name: "设计师", role: "设计", skills: [], workflow: [] },
];
const team = {
  id,
  name: "测试组",
  space: "team",
  leader: "lead",
  kind: "custom",
  revision: 3,
  memberRevision: 5,
  canManageMembers: true,
  charter: "初始纲领",
  pending: null,
  members: [
    { id: "member", name: "设计师", template: "BOT-005" },
    { id: "lead", name: "负责人甲", template: "BOT-002" },
  ],
};
const refreshSpaces = vi.fn(async () => {}),
  openChat = vi.fn();
const inbox = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const position = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const post = vi.fn<(init: RequestInit) => Promise<Response>>(),
  get = vi.fn<() => Promise<Response>>();
let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  admin = false;
  refreshSpaces.mockReset().mockResolvedValue(undefined);
  get
    .mockReset()
    .mockImplementation(async () =>
      Response.json({ templates, canCreatePrivateTeam: true, items: [team] }),
    );
  position.mockReset();
  inbox.mockReset();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  post.mockReset().mockImplementation(async () => Response.json({ id }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.startsWith("/api/v1/torchling/ai-organizations/member-confirmations"))
      return inbox(url, init);
    if (url.startsWith("/api/v1/torchling/positions")) return position(url, init);
    if (url === "/api/v1/torchling/org/studio")
      return Response.json({ bots: [], teams: [], items: [], platform: [] });
    if (url !== "/api/v1/torchling/ai-organizations") throw Error("unexpected request");
    return init.method === "POST" ? post(init) : get();
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const button = (text: string) =>
  [...host.querySelectorAll("button")].find((b) => b.textContent === text);
const ready = async (text: string) =>
  vi.waitFor(async () => {
    await act(flush);
    expect(host.textContent).toContain(text);
  });
async function click(text: string) {
  await ready(text);
  expect(button(text)?.disabled, text).toBe(false);
  await act(async () => button(text)!.click());
}
async function render(readOnly = false, space = "home") {
  await act(async () =>
    root.render(
      <QueryUserProvider value="employee">
        <SpaceRpcProvider spaceId={space}>
          <AiOrganizations
            readOnly={readOnly}
            surface="embedded"
            openChat={openChat}
            refreshSpaces={refreshSpaces}
          />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
}
async function fill(selector: string, value: string) {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function createTeam() {
  await render();
  await click("新建 AI 组织");
  await fill("#team-name", "测试组");
  await fill("#team-charter", "目标");
}
const payload = (n = 0) => JSON.parse(String(post.mock.calls[n]![0].body));
it("submits once on click, shows progress, and refreshes the new team and roster", async () => {
  const wait = deferred<Response>();
  get.mockResolvedValueOnce(Response.json({ items: [], templates, canCreatePrivateTeam: true }));
  post.mockReturnValueOnce(wait.promise);
  await createTeam();
  await click("创建独立空间及成员");
  expect(host.querySelector("progress")).toBeTruthy();
  expect(button("创建中…")!.disabled).toBe(true);
  expect(post).toHaveBeenCalledTimes(1);
  expect(payload()).toEqual({
    action: "create",
    requestId: expect.any(String),
    name: "测试组",
    kind: "custom",
    charter: "目标",
    members: [{ template: "BOT-002" }],
  });
  expect(new Headers(post.mock.calls[0]![0].headers).get("x-rakazo-space-id")).toBe("home");
  await act(async () => wait.resolve(Response.json({ id })));
  await ready("已创建「测试组」");
  expect(refreshSpaces).toHaveBeenCalledOnce();
  expect(get).toHaveBeenCalledTimes(2);
  expect(host.querySelector("progress")).toBeNull();
});
it("sends only the template and trimmed optional name, with the chosen leader first", async () => {
  await createTeam();
  await click("添加成员");
  await fill('input[id$="-1-name"]', " 设计甲 ");
  await click("设为负责人");
  await click("创建独立空间及成员");
  expect(payload().members).toEqual([
    { template: "BOT-005", name: "设计甲" },
    { template: "BOT-002" },
  ]);
});
it("creates a separate organization when adapting an existing roster, without mutating the original", async () => {
  await render();
  await click("以此为模板新建");
  await click("移除此成员");
  await fill('input[id$="-0-name"]', "新负责人");
  await click("创建独立空间及成员");
  expect(payload()).toEqual({
    action: "create",
    requestId: expect.any(String),
    name: "测试组 副本",
    kind: "custom",
    charter: "初始纲领",
    members: [{ template: "BOT-002", name: "新负责人" }],
  });
});
it("retains one leader and caps the roster at sixteen", async () => {
  get.mockResolvedValueOnce(
    Response.json({
      templates,
      canCreatePrivateTeam: true,
      items: [
        {
          ...team,
          members: [
            team.members[1],
            ...Array.from({ length: 14 }, (_, i) => ({ ...team.members[0], id: `m${i}` })),
          ],
        },
      ],
    }),
  );
  await render();
  await click("以此为模板新建");
  await click("添加成员");
  expect(button("添加成员")!.disabled).toBe(true);
  expect(
    [...host.querySelectorAll("button")].filter((b) => b.textContent === "移除此成员"),
  ).toHaveLength(15);
});
it("proposes a charter against the displayed revision, keeping the change id for chat confirmation", async () => {
  post.mockImplementationOnce(async () => {
    get.mockResolvedValueOnce(
      Response.json({
        templates,
        items: [{ ...team, pending: { id: change, charter: "修订稿" } }],
      }),
    );
    return Response.json({ id: change });
  });
  await render();
  await click("编辑组织纲领");
  expect(button("保存变更草稿")!.disabled).toBe(true);
  expect(button("添加成员")).toBeUndefined();
  await fill("#team-charter", "修订稿");
  await click("保存变更草稿");
  expect(payload()).toEqual({ action: "propose", id, revision: 3, charter: "修订稿" });
  await ready(`确认组织纲领 ${change}`);
  await click("进入负责人会话");
  expect(openChat).toHaveBeenCalledWith("team", "lead");
  expect(refreshSpaces).not.toHaveBeenCalled();
});
it("blocks stale proposal retries until the current charter is reviewed", async () => {
  post.mockResolvedValueOnce(Response.json({ error: "changed" }, { status: 409 }));
  await render();
  await click("编辑组织纲领");
  await fill("#team-charter", "输入内容");
  await click("保存变更草稿");
  await ready("组织状态已变化");
  expect(button("保存变更草稿")!.disabled).toBe(true);
  get.mockResolvedValueOnce(
    Response.json({ templates, items: [{ ...team, revision: 4, charter: "新版" }] }),
  );
  await click("重新读取");
  await ready("载入最新纲领");
  expect(host.querySelector<HTMLTextAreaElement>("#team-charter")!.value).toBe("输入内容");
  expect(button("保存变更草稿")!.disabled).toBe(true);
  expect(post).toHaveBeenCalledTimes(1);
});
it("hides management and confirmation controls in read-only mode", async () => {
  get.mockResolvedValueOnce(
    Response.json({
      templates,
      canCreatePrivateTeam: true,
      items: [{ ...team, pending: { id: change, charter: "草稿" } }],
    }),
  );
  await render(true);
  await ready("初始纲领");
  for (const label of ["新建 AI 组织", "编辑组织纲领", "以此为模板新建"])
    expect(button(label)).toBeUndefined();
  expect(host.querySelector("code")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});
it("does not expose cached records or actions on a forbidden refresh", async () => {
  root.queryClient.setQueryData(["ai-organizations", "employee", "home"], {
    templates,
    items: [team],
  });
  get.mockResolvedValueOnce(Response.json({ error: "denied" }, { status: 403 }));
  await render();
  await ready("当前账号无法管理");
  expect(host.textContent).not.toContain("测试组");
  expect(button("新建 AI 组织")).toBeUndefined();
  await click("重试");
  await ready("新建 AI 组织");
});
it("retains the original request when creation is uncertain", async () => {
  post.mockRejectedValueOnce(Error("network"));
  await createTeam();
  await click("创建独立空间及成员");
  await ready("创建结果未知");
  expect(host.querySelector("fieldset")?.disabled).toBe(true);
  await click("用原请求重试");
  await ready("已创建");
  expect(payload(1)).toEqual(payload());
});
it("does not offer a second submission after a saved team fails to refresh", async () => {
  refreshSpaces.mockRejectedValueOnce(Error("offline"));
  await createTeam();
  await click("创建独立空间及成员");
  await ready("列表未完全刷新");
  expect(host.querySelector("form")).toBeNull();
  expect(post).toHaveBeenCalledOnce();
});
async function inspectMembers() {
  await render();
  await ready("成员与初始能力");
  const toggle = [...host.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("成员与初始能力"),
  );
  await act(async () => toggle!.click());
  await ready("推荐技能");
}
it("explains link-only removal without proposing a private role change or archive", async () => {
  get.mockResolvedValueOnce(
    Response.json({
      templates,
      items: [
        {
          ...team,
          members: [
            ...team.members,
            {
              id: "outside",
              name: "调研助手",
              template: "linked",
              membershipKind: "external_link",
              canRemoveOrArchive: true,
            },
            {
              id: "locked",
              name: "受保护成员",
              template: "BOT-002",
              membershipKind: "native",
              canRemoveOrArchive: false,
            },
          ],
        },
      ],
    }),
  );
  await inspectMembers();
  expect(button("调整调研助手的任职")).toBeUndefined();
  expect(button("移除受保护成员")).toBeUndefined();
  await click("移除调研助手");
  expect(host.textContent).toContain(
    "仅解除该 Bot 与当前 AI 组织的成员关系，保留该 Bot 本体、配置与所有历史记录",
  );
  expect(host.textContent).not.toContain("归档");
  expect(post).not.toHaveBeenCalled();
});
const proposal = () => ({
  id: change,
  summary: "提议调整设计师",
  expiresAt: new Date(Date.now() + 60000).toISOString(),
});
const current = {
  kind: "private",
  roles: ["ROLE-005"],
  revision: 7,
  options: [
    { id: "ROLE-002", name: "组织策划", duties: "协调" },
    { id: "ROLE-005", name: "设计岗位", duties: "设计" },
  ],
};
it("only proposes visible roles and never calls full replacement for a filtered record", async () => {
  const historical = ["ROLE-005", "ROLE-009", "ROLE-010"];
  position.mockResolvedValueOnce(
    Response.json({
      ...current,
      roles: historical.filter((k) => current.options.some((o) => o.id === k)),
    }),
  );
  post.mockResolvedValueOnce(Response.json(proposal()));
  await inspectMembers();
  expect(position).not.toHaveBeenCalled();
  expect(button("移除负责人甲")).toBeUndefined();
  await click("调整设计师的任职");
  await ready("组织策划");
  expect(host.textContent).not.toMatch(/ROLE-009|ROLE-010/);
  await act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
  await click("提议调整岗位");
  await ready("尚未生效");
  expect(position).toHaveBeenCalledTimes(1);
  expect(position.mock.calls[0]![0]).toBe("/api/v1/torchling/positions?bot=member");
  for (const init of [position.mock.calls[0]![1], post.mock.calls[0]![0]])
    expect(new Headers(init.headers).get("x-rakazo-space-id")).toBe("team");
  expect(payload()).toEqual({
    action: "proposeMember",
    id,
    revision: 3,
    memberRevision: 5,
    change: { op: "assign", bot: "member", roles: ["ROLE-005", "ROLE-002"], positionRevision: 7 },
  });
  expect(inbox).not.toHaveBeenCalled();
  await click("去负责人会话确认");
  expect(openChat).toHaveBeenCalledWith("team", "lead");
});
it("uses the existing team for additions and removals without mutating the leader", async () => {
  post.mockImplementation(async () => Response.json(proposal()));
  await inspectMembers();
  await click("新增组织成员");
  await fill('input[id$="member"]', "新成员");
  await click("提议加入组织");
  await ready("待本人确认");
  expect(payload()).toEqual({
    action: "proposeMember",
    id,
    revision: 3,
    memberRevision: 5,
    change: { op: "add", template: "BOT-002", name: "新成员" },
  });
  await click("移除设计师");
  await click("提议移除成员");
  expect(payload(1).change).toEqual({ op: "remove", bot: "member" });
  expect(host.textContent).toContain("保留历史记录");
  expect(inbox).not.toHaveBeenCalled();
});
it.each([false, true])(
  "checks enterprise permission on the private teams alias for admin=%s",
  async (allowed) => {
    admin = allowed;
    get.mockResolvedValueOnce(
      Response.json({ templates, canCreatePrivateTeam: true, items: [team] }),
    );
    await act(async () =>
      root.render(
        <QueryUserProvider value="employee">
          <SpaceRpcProvider spaceId="home">
            <MemoryRouter initialEntries={["/w/org/private-teams"]}>
              <Routes>
                <Route path="/w/org/ai-orgs" element={<Organization tab="ai-orgs" />} />
                <Route path="/w/org/private-teams" element={<Organization tab="private-teams" />} />
              </Routes>
            </MemoryRouter>
          </SpaceRpcProvider>
        </QueryUserProvider>,
      ),
    );
    await ready(allowed ? "新建 AI 组织" : "我的私人 Bot");
    expect(host.querySelector('[data-org-page="ai-orgs"]')).toBeTruthy();
    expect(host.querySelector('a[href="/w/org/admin"]')).toBeNull();
    expect(Boolean(button("新建 AI 组织"))).toBe(allowed);
    expect(Boolean(button("编辑组织纲领"))).toBe(allowed);
    expect(post).not.toHaveBeenCalled();
  },
);
it("limits private team editing to manageable teams and submits scoped membership proposals", async () => {
  get.mockResolvedValueOnce(
    Response.json({
      templates,
      canCreatePrivateTeam: true,
      items: [{ ...team, id: change, name: "默认团队", canManageMembers: false }, team],
    }),
  );
  post.mockImplementation(async () => Response.json(proposal()));
  await act(async () =>
    root.render(
      <QueryUserProvider value="employee">
        <SpaceRpcProvider spaceId="home">
          <AiOrganizations
            surface="embedded"
            readOnly={false}
            privateTeams
            openChat={openChat}
            refreshSpaces={refreshSpaces}
          />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
  await ready("新建 AI 组织");
  const editable = [...host.querySelectorAll("button")].filter(
    (el) => el.textContent === "编辑组织纲领",
  );
  expect(editable).toHaveLength(1);
  expect(editable[0]!.closest("div")?.parentElement?.textContent).toContain("测试组");
  const toggles = [...host.querySelectorAll("button")].filter((b) =>
    b.textContent?.includes("成员与初始能力"),
  );
  expect(toggles).toHaveLength(2);
  await act(async () => toggles[0]!.click());
  await ready("当前仅可查看成员");
  expect(button("新增组织成员")).toBeUndefined();
  await act(async () => toggles[1]!.click());
  await click("新增组织成员");
  await fill('input[id$="member"]', "团队伙伴");
  await click("提议加入组织");
  await ready("待本人确认");
  expect(payload()).toMatchObject({ id, action: "proposeMember", memberRevision: 5 });
  expect(new Headers(post.mock.calls[0]![0].headers).get("x-rakazo-space-id")).toBe("team");
});
it("fails closed if private capabilities are absent on refresh", async () => {
  await inspectMembers();
  await click("新增组织成员");
  await ready("提议加入组织");
  get.mockResolvedValueOnce(
    Response.json({ templates, items: [{ ...team, canManageMembers: undefined }] }),
  );
  await click("刷新");
  await ready("当前仅可查看成员");
  for (const label of [
    "新建 AI 组织",
    "以此为模板新建",
    "新增组织成员",
    "提议加入组织",
    "调整设计师的任职",
    "移除设计师",
  ])
    expect(button(label)).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});
it("offers no writes on a server without a member revision", async () => {
  get.mockResolvedValueOnce(
    Response.json({ templates, items: [{ ...team, memberRevision: undefined }] }),
  );
  await inspectMembers();
  await ready("当前仅可查看成员");
  expect(button("新增组织成员")).toBeUndefined();
  expect(button("调整设计师的任职")).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});
it("excludes shared members from direct assignments", async () => {
  position.mockResolvedValueOnce(
    Response.json({ kind: "shared", roles: [], revision: 0, options: [] }),
  );
  await inspectMembers();
  await click("调整设计师的任职");
  await ready("不支持直接调整任职");
  expect(button("提议调整岗位")).toBeUndefined();
});
it("does not submit a partial replacement when the role catalog lost an existing assignment", async () => {
  position.mockResolvedValueOnce(
    Response.json({ kind: "private", roles: ["ROLE-005"], revision: 7, options: [] }),
  );
  await inspectMembers();
  await click("调整设计师的任职");
  await ready("任职记录与可选岗位不一致");
  expect(button("提议调整岗位")).toBeUndefined();
  expect(position).toHaveBeenCalledTimes(1);
});
it("requires a new scoped read even when another permission check was cached", async () => {
  root.queryClient.setQueryData(["torchling", "position-settings", "employee", "team", "member"], {
    kind: "private",
    roles: [],
    revision: 2,
    options: [{ id: "ROLE-005", name: "旧数据", duties: "旧职责" }],
  });
  const wait = deferred<Response>();
  position.mockReturnValueOnce(wait.promise);
  await inspectMembers();
  await click("调整设计师的任职");
  await ready("正在核实任职权限");
  expect(button("提议调整岗位")).toBeUndefined();
  await act(async () => wait.resolve(Response.json({ error: "denied" }, { status: 403 })));
  await ready("无法读取任职");
  expect(host.textContent).not.toContain("旧职责");
  expect(button("提议调整岗位")).toBeUndefined();
});
it("keeps a conflicted role proposal without ever falling back to direct assignment", async () => {
  position.mockResolvedValueOnce(Response.json(current));
  post.mockResolvedValueOnce(Response.json({ error: "changed" }, { status: 409 }));
  await inspectMembers();
  await click("调整设计师的任职");
  await ready("组织策划");
  const input = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  await act(async () => input.click());
  await click("提议调整岗位");
  await ready("重新申请");
  expect(input.checked).toBe(true);
  expect(position).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
});
async function renderChat(inGroup = false, threadId = "thread", leader = "lead") {
  const props = {
    userId: "employee",
    inGroup,
    embedded: false,
    active: { id: "lead", spaceId: "team", threadId: "thread" },
    activeSnapshot: { threadId, botId: "lead", messages: [] },
    spaces: [{ id: "team", aiLeaderBotId: leader }],
    composer: { sending: false },
    chatPreferences: {},
    view: {},
    showNewBotPrompt: true,
    refreshBots: refreshSpaces,
  } as unknown as ComponentProps<typeof WorkbenchChatArea>;
  await act(async () =>
    root.render(
      <QueryUserProvider value="employee">
        <SpaceRpcProvider spaceId="team">
          <WorkbenchChatArea {...props} />
        </SpaceRpcProvider>
      </QueryUserProvider>,
    ),
  );
}
it("never offers a decision in a group, stale thread or non-leader chat", async () => {
  await renderChat(true);
  await renderChat(false, "old");
  await renderChat(false, "thread", "other");
  expect(inbox).not.toHaveBeenCalled();
});
it("confirms in the leader chat only, retries with one nonce and refreshes the real roster", async () => {
  const pending = { teamId: id, name: "测试组", items: [proposal()] };
  inbox
    .mockResolvedValueOnce(Response.json(pending))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(
      Response.json({
        applied: true,
        proposalId: change,
        auditId: crypto.randomUUID(),
        revision: 4,
        memberRevision: 6,
        bot: "member",
      }),
    )
    .mockResolvedValueOnce(Response.json({ ...pending, items: [] }));
  await renderChat();
  await ready("提议调整设计师");
  expect(inbox.mock.calls[0]![0]).toContain("?leader=lead&threadId=thread");
  await click("确认此变更");
  await ready("确认结果未知");
  await click("确认此变更");
  await vi.waitFor(async () => {
    await act(flush);
    expect(
      toast.getToasts().some((item) => "title" in item && item.title === "成员变更已生效"),
    ).toBe(true);
    expect(host.querySelector('[aria-label="成员提案"]')).toBeNull();
  });
  const first = inbox.mock.calls[1]![1];
  expect(JSON.parse(String(first.body))).toEqual({
    teamId: id,
    proposalId: change,
    leader: "lead",
    threadId: "thread",
    confirm: true,
    nonce: expect.any(String),
  });
  expect(first.body).toBe(inbox.mock.calls[2]![1].body);
  expect(new Headers(first.headers).get("x-rakazo-space-id")).toBe("team");
  expect(refreshSpaces).toHaveBeenCalledOnce();
  expect(button("确认此变更")).toBeUndefined();
  expect(post).not.toHaveBeenCalled();
});
it("does not offer a known expired decision", async () => {
  inbox.mockResolvedValueOnce(
    Response.json({
      teamId: id,
      name: "测试组",
      items: [{ ...proposal(), expiresAt: new Date(0).toISOString() }],
    }),
  );
  await renderChat();
  await act(flush);
  expect(host.querySelector('[aria-label="成员提案"]')).toBeNull();
  expect(button("确认此变更")).toBeUndefined();
  expect(inbox).toHaveBeenCalledOnce();
});
it("discards a form if the workspace changes", async () => {
  await createTeam();
  await render(false, "next");
  await ready("新建 AI 组织");
  expect(host.querySelector("form")).toBeNull();
  expect(post).not.toHaveBeenCalled();
});
