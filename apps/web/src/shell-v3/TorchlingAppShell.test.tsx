// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import type { Bot } from "@rakazo/contracts";
import { BOT_COLORS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import {
  cssVariableName,
  renderTokensCss,
  torchlingDarkTokens,
  torchlingLightTokens,
  UI_APPEARANCE_STORAGE_KEY,
} from "@rakazo/ui-tokens";
import { act } from "react";
import { createMemoryRouter, MemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  applyUiAppearance,
  getUiAppearancePreference,
  setUiAppearance,
  watchSystemAppearance,
} from "../lib/preferences/ui-appearance";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { ChatHeader } from "../pages/shell/chat/chat-header";
import { TorchlingHome } from "../pages/torchling/Home";
import { CustomerPortal } from "./CustomerPortal";
import { connectedResponse } from "./connected.test-support";
import type { Directory } from "./directory";
import { navigationAccess } from "./navigation-cache";
import { retiredSpaceTarget } from "./registry";
import { TorchlingAppShell } from "./TorchlingAppShell";

const { prime } = vi.hoisted(() => ({
  prime: vi.fn(async (spaceId: string) => ({ me: { spaceId, userId: "member" } })),
}));

vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../lib/bootstrap", () => ({
  primeSpaceBootstrap: prime,
  applyAccountCapabilities: vi.fn(),
  discardPrimedBootstrap: vi.fn(),
}));
vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../lib/auth/auth", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "member", name: "林清" } } }) },
}));
vi.mock("../lib/auth/sign-out", () => ({ useSignOut: () => ({ logOut: vi.fn() }) }));
vi.mock("../pages/shell/chat/CompanyPrivateChat", () => ({
  CompanyPrivateChat: ({ bot, headerActions }: { bot: string; headerActions: React.ReactNode }) => (
    <header data-private-chat={bot}>{headerActions}</header>
  ),
}));
vi.mock("../components/integrations/skills-dialog", () => ({ SkillsPanel: () => null }));
vi.mock("../pages/plugins/PluginsOverlay", () => ({ PluginsPanel: () => null }));
vi.mock("../pages/space/Board", () => ({ BoardPage: () => <p data-board="">看板</p> }));
vi.mock("../pages/torchling/devices/DevicesPage", () => ({ DevicesPage: () => <p>设备绑定</p> }));
vi.mock("../pages/Shell", async () => {
  const { WorkbenchList } = await import("./workbench/panels");
  return {
    ShellPage: ({ embedded }: { embedded: boolean }) => (
      <div data-embedded={embedded}>
        <WorkbenchList bots={[]} mobileOpen={false} close={() => {}} />
      </div>
    ),
  };
});

vi.mock("../pages/auth/AdminDefaultsPage", () => ({
  AdminDefaultsPage: ({ surface }: { surface: string }) => <div data-permissions={surface} />,
}));
vi.mock("../pages/auth/CompanyWorkspacesPage", () => ({
  CompanyWorkspacesPage: ({ section }: { section: string }) => <div data-workspaces={section} />,
}));
vi.mock("../pages/settings/DebugWindow", () => ({ DebugWindow: () => null }));
vi.mock("../pages/settings/UsageSettingsPanel", () => ({ UsageSettingsPanel: () => null }));
vi.mock("../pages/torchling/ProjectAdmin", () => ({ ProjectAdmin: () => <div data-grants /> }));

const { structure } = vi.hoisted(() => ({ structure: vi.fn() }));
vi.mock("../pages/torchling/org", () => ({
  OrgStructurePage: structure,
  AdminOrgStructurePage: structure,
  setActiveSpaceId: vi.fn(),
}));
vi.mock("../pages/role-workbench/private-roles", () => ({
  StandardsReader: () => <div data-standards />,
  RoleLibrary: () => <div data-roles />,
}));
vi.mock("../pages/role-workbench/ai-organizations", () => ({
  AiOrganizations: () => <div data-ai />,
}));
vi.mock("../components/bot-templates/bot-templates-dialog", () => ({
  BotTemplatesPanel: () => <div data-templates />,
}));

const member = { id: "member", name: "林清" };
const directory = {
  uid: "member",
  people: [member],
  spaces: [{ kind: "private", id: "home", name: "个人" }],
  bots: [
    { id: "a", name: "其他", isMain: false },
    { id: "b", name: "我的主助手", isMain: true },
  ],
  publicBots: [
    { id: "all", name: "全员助手", allMembers: true, unread: 4 },
    { id: "part", name: "指定助手", recipients: ["member"] },
    { id: "pr", name: "项目助手", projectId: "project" },
  ],
};
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let router: ReturnType<typeof createMemoryRouter>;
const request = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  document.documentElement.dataset.theme = "light";
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  root.queryClient.clear();
  host.remove();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.torchlingTheme;
  document.documentElement.style.removeProperty("color-scheme");
  document.documentElement.style.removeProperty("background-color");
  localStorage.removeItem(UI_APPEARANCE_STORAGE_KEY);
  localStorage.removeItem("rakazo:space-id");
  sessionStorage.removeItem("torchling:workspace-selection:member");
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

async function start(
  path: string,
  admin = false,
  isProjectAdmin = false,
  overrides: Partial<Directory> = {},
) {
  request.mockImplementation(async (url: string) => {
    if (url === "/api/auth/account-security") return new Response(null, { status: 404 });
    if (url === "/api/v1/torchling/torchlink/status") return new Response(null, { status: 404 });
    if (url.startsWith("/api/v1/torchling/connected/")) return connectedResponse(url);
    if (url === "/api/v1/torchling/workspaces")
      return Response.json({ ...directory, admin, isProjectAdmin, ...overrides });
    if (url === "/api/v1/torchling/file-spaces/overview")
      return Response.json({
        uid: "member",
        spaces: [
          {
            kind: "shared",
            bots: (overrides.publicBots ?? directory.publicBots).map((b) => ({
              id: b.id,
              status: "在岗",
            })),
          },
          { kind: "project", bots: [{ id: "approved", status: "在岗" }] },
        ],
      });
    if (url.startsWith("/api/torchling/work-overview?"))
      return Response.json({
        ok: true,
        visibleSpaces: overrides.spaces ?? directory.spaces,
        items: [],
        needsMe: [],
        groups: [],
        counts: {
          total: 0,
          open: 0,
          approved: 0,
          pending_review: 0,
          returned: 0,
          mineDeduplicated: 0,
          myOpenDecisions: 0,
        },
      });
    if (url.startsWith("/api/v1/torchling/work-decisions?"))
      return Response.json({ ok: true, items: [], nextCursor: null });
    if (url === "/api/torchling/goals/overview" || url === "/api/v1/torchling/ai-meetings")
      return Response.json({
        ok: true,
        uid: "member",
        visibleSpaces: overrides.spaces,
        goals: [],
        items: [],
        counts: { runningMeetings: 0, pendingMeMeetings: 0, pendingMyDecisions: 0 },
      });
    if (url === "/api/torchling/groups/candidates") return Response.json({ humans: [], bots: [] });
    if (url === "/api/torchling/groups" || url === "/api/torchling/groups/inbox")
      return Response.json({
        me: member,
        space: { id: "company" },
        items: [
          {
            groupId: "g",
            name: "联络群",
            active: true,
            spaceId: "company",
            spaceName: enterprise.name,
          },
        ],
        invitations: [],
      });
    if (url === "/api/v1/torchling/bot-access/projects/project/bots")
      return Response.json({
        projectId: "project",
        bots: [{ id: "approved", name: "获准助手", projectId: "project" }],
      });
    if (url === "/api/v1/torchling/org/studio")
      return Response.json({
        items: [],
        platform: [],
        bots: [],
        teams: [
          { id: "removed", space: "hidden" },
          { id: "team", space: "allowed" },
          { id: "other", space: "later" },
        ],
      });
    if (url === "/api/v1/torchling/workflow-drafts") return Response.json({ items: [] });
    if (url === "/api/v1/torchling/organization-workflows")
      return Response.json({ flows: [], spaces: [], canCreate: admin, isEnterpriseAdmin: admin });
    if (url === "/api/v1/torchling/dialogues") return Response.json({ uid: "member", items: [] });
    if (url === "/api/v1/torchling/dialogues/peer")
      return Response.json({ uid: "member", messages: [] });
    if (url === "/api/v1/torchling/dialogues/settings/save") return Response.json({ ok: true });
    if (
      url === "/api/v1/torchling/dialogues?q=agenda" ||
      url === "/api/v1/torchling/company-bots/public/private-chat?q=agenda"
    )
      return Response.json({
        uid: "member",
        items: [{ id: "peer", summary: url.includes("company-bots") ? "助手日程" : "同事日程" }],
      });
    if (url.startsWith("/api/torchling/work?"))
      return Response.json({ me: member, space: { id: "home" }, items: [] });
    throw Error(`Unexpected request ${url}`);
  });
  router = createMemoryRouter(
    [
      { path: "/portal/customer/:id", element: <CustomerPortal /> },
      {
        element: <TorchlingAppShell uid="member" />,
        children: [
          "/w/workbench/:botId?",
          "/w/:section/*",
          "/admin/*",
          "/app",
          "/app/:botId",
          "/governance/*",
        ].map((path) => ({ path, element: <TorchlingHome /> })),
      },
    ],
    { initialEntries: [path] },
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="member">
        <RouterProvider router={router} />
      </QueryUserProvider>,
    ),
  );
}
async function ready(selector: string, content?: string) {
  await vi.waitFor(
    async () => {
      await act(flush);
      expect(host.querySelector(selector), host.textContent ?? "").toBeTruthy();
      if (content) expect(host.textContent).toContain(content);
    },
    { timeout: 5000 },
  );
}
it.each(["list", "goals", "meetings"])(
  "cold-starts %s without waiting for single-space bootstrap",
  async (tab) => {
    const stuck = prime.mockImplementation(() => new Promise(() => {}));
    try {
      await start("/w/tasks/" + tab, false, false, { spaces: directory.spaces });
      await ready(
        'nav[aria-label="任务分类"]',
        tab === "list" ? "暂无任务" : tab === "goals" ? "暂无目标" : "暂无匹配的会议",
      );
      expect(stuck).not.toHaveBeenCalled();
      if (tab === "list") {
        const reads = request.mock.calls.filter(([url]) => String(url).includes("work-overview"));
        expect(reads.map(([url]) => url)).toEqual(["/api/torchling/work-overview?limit=50"]);
        expect(new Headers(reads[0]?.[1]?.headers).has("x-rakazo-space-id")).toBe(false);
        expect(host.querySelector('[aria-label="任务状态概览"] strong')?.textContent).toBe("0");
        expect(host.textContent).not.toContain("正在加载任务");
      }
    } finally {
      stuck.mockReset();
    }
  },
);
it.each(["goals", "meetings"])(
  "keeps task navigation on %s with stale URL and remembered scopes",
  async (tab) => {
    const spaces = [
      ...directory.spaces,
      { id: "p", kind: "project", name: "有效项目" },
      { id: "shared", kind: "shared", name: "公共目录" },
      { id: "paused", kind: "project", name: "归档项目", lifecycle: { state: "archived" } },
    ];
    sessionStorage.setItem(
      "torchling:workspace-selection:member",
      JSON.stringify({ module: "revoked" }),
    );
    const first = "/w/tasks/" + tab;
    await start(first + "?spaceId=revoked&scope=shared&scope=paused", false, false, { spaces });
    const check = async (path: string) => {
      await ready(
        'nav[aria-label="任务分类"]',
        path.endsWith("goals") ? "暂无目标" : "暂无匹配的会议",
      );
      expect(router.state.location).toMatchObject({ pathname: path, search: "" });
      expect(host.textContent).toContain("有效项目");
      expect(host.textContent).not.toMatch(/访问权限已变化|公共目录|归档项目/);
      expect(navigationAccess().blocked).toBeFalsy();
    };
    await check(first);
    await act(async () => {
      await router.navigate("/w/tasks/list?spaceId=home");
    });
    await ready('nav[aria-label="任务分类"]');
    const second = "/w/tasks/" + (tab === "goals" ? "meetings" : "goals");
    await act(async () =>
      host.querySelector<HTMLAnchorElement>('a[href="' + second + '"]')!.click(),
    );
    await check(second);
    const reads = request.mock.calls.filter(([url]) => /\/(goals|ai-meetings)/.test(url));
    expect(reads.map(([url]) => url).sort()).toEqual([
      "/api/torchling/goals/overview",
      "/api/v1/torchling/ai-meetings",
    ]);
    for (const [, init] of reads)
      expect(new Headers(init?.headers).has("x-rakazo-space-id")).toBe(false);
  },
);

it("recognizes only retired space leaves and always targets the clean board path", () => {
  for (const base of ["w", "torchling"]) {
    for (const name of ["drive", "google-drive", "googleDrive", "gdrive"]) {
      expect(retiredSpaceTarget("/" + base + "/space/" + name + "/")).toBe("/w/space/board");
    }
  }
  expect(retiredSpaceTarget("/w/space/board")).toBeUndefined();
  expect(retiredSpaceTarget("/w/space/drive/other")).toBeUndefined();
});

it("retains the verified space through local switches and clears it on directory revocation", async () => {
  const spaces = [...directory.spaces, { id: "project", kind: "project" as const, name: "项目" }];
  const board = "/w/space/board?spaceId=project";
  await start(board, false, false, { spaces });
  await ready("[data-board]");
  await act(async () => {
    await router.navigate("/w/space/usage?spaceId=project");
  });
  await act(async () => {
    await router.navigate(board);
  });
  await ready("[data-board]");
  expect(prime).toHaveBeenCalledTimes(1);
  expect(request.mock.calls.filter(([url]) => url === "/api/v1/torchling/workspaces")).toHaveLength(
    1,
  );
  await act(async () =>
    root.queryClient.setQueryData(["torchling", "directory", "member"], {
      ...directory,
      admin: false,
    }),
  );
  await ready('[role="alert"]', "当前空间不可用");
  expect(host.querySelector("[data-board]")).toBeNull();
});

const rail = 'nav[aria-label="主导航"]';
function labels(selector: string) {
  return [...host.querySelectorAll(`${selector} a`)].map((a) => a.textContent).filter(Boolean);
}
async function click(text: string) {
  const action = [...host.querySelectorAll<HTMLElement>("a,button")].find((a) =>
    a.textContent?.includes(text),
  );
  expect(action).toBeTruthy();
  await act(async () => action?.click());
}

it.each([
  "/w/manage",
  "/w/manage/usage",
  "/w/manage/external-services",
  "/w/manage/debug",
  "/w/manage/collaboration",
  "/admin/torchling",
  "/admin/defaults",
  "/app?settings=bot-debug&debugWindow=1",
  "/w/org/admin",
])("denies a fresh member visit to %s before bootstrap or management reads", async (path) => {
  await start(path);
  await ready('[role="alert"]');
  expect(host.textContent).toContain("403");
  expect(labels(rail)).not.toContain("管理");
  expect(host.textContent).not.toMatch(/公共 AI 组织|对外服务发布台/);
  expect(prime).not.toHaveBeenCalled();
  expect(request.mock.calls.map(([url]) => url)).toEqual(["/api/v1/torchling/workspaces"]);
});

it("keeps a T47-only member out of collaboration approvals", async () => {
  root.queryClient.setQueryData(["torchling", "directory", "member"], {
    ...directory,
    admin: true,
  });
  await start("/w/manage/project-admins", false, true);
  await ready('[role="alert"]');
  expect(host.textContent).toContain("403");
  expect(labels(rail)).toHaveLength(8);
  expect(request).toHaveBeenCalledTimes(1);
  expect(prime).not.toHaveBeenCalled();
});

it("embeds permissions, approvals and the external service console only inside management", async () => {
  await start("/w/manage", true);
  await ready('[data-permissions="embedded"]');
  expect(labels(rail)).toEqual([
    "消息",
    "工作台",
    "任务",
    "日程",
    "邮件",
    "组织",
    "空间",
    "能力",
    "管理",
  ]);
  expect(labels('nav[aria-label="管理分类"]')).toEqual([
    "智能权限",
    "成员管理",
    "用量",
    "上下文调试",
    "协作审批",
    "对外服务发布台",
  ]);
  expect(labels(rail)).not.toContain("对外服务发布台");
  const nav = host.querySelector(rail);
  await click("协作审批");
  await ready('[data-workspaces="approvals"]');
  expect(labels('nav[aria-label="协作审批分类"]')).toEqual(["工作空间审批", "授权项目管理员"]);
  await click("授权项目管理员");
  await ready("[data-grants]");
  await click("对外服务发布台");
  await ready('input[name="lookup"]', "公共 Bot 策略");
  expect(router.state.location.pathname).toBe("/w/manage/external-services");
  expect(host.querySelector(rail)).toBe(nav);
});

it.each(["project", "bot"])(
  "moves legacy %s applications to the matching space tab",
  async (section) => {
    await import("./SpaceMatrix");
    await start(`/w/manage/collaboration?review=${section}`, true);
    await ready(`[data-workspaces="${section}"]`);
    expect(router.state.location.pathname).toBe("/w/space/workspaces");
    expect(router.state.historyAction).toBe("REPLACE");
  },
);

it.each(["work=older", "work=stale&workId=older"])(
  "canonicalizes Harness work links (%s)",
  async (query) => {
    await import("./Services");
    await start(`/w/tasks?spaceId=home&${query}`);
    await ready('[aria-label="任务分类"]');
    expect(router.state.location.pathname).toBe("/w/tasks/list");
    expect(router.state.location.search).toBe("?spaceId=home&workId=older");
    expect(router.state.historyAction).toBe("REPLACE");
  },
);

const enterprise = { id: "company", name: "企业工作空间", kind: "shared", manager: true };
const projectSpace = { id: "project", name: "设计项目", kind: "project" };
const aiSpace = { id: "team", name: "研究组", kind: "ai-organization" };
const picker = '[role="combobox"][aria-label="所在空间"]';
const list = 'aside[aria-label="会话"]';

it("uses the same collaborative spaces for message navigation, filters and group creation", async () => {
  await start("/w/workbench/b?spaceId=home", true, false, {
    spaces: [
      ...directory.spaces,
      projectSpace,
      { id: "mine", kind: "private", name: "自定义名称" },
      enterprise,
      aiSpace,
    ],
    people: [member, { id: "peer", name: "林同事" }],
    publicBots: [
      { id: "all", name: "协作小助手" },
      { id: "a", name: "重复助手" },
      { id: "hidden", name: "私人助手", scope: "private" },
    ],
  });
  await ready('[aria-label="工作台会话"]', "我的主助手");
  await click("消息");
  await ready(list, "联络群");
  expect(prime).toHaveBeenLastCalledWith("company");
  const items = () => host.querySelector(list)?.textContent;
  expect(items()).toContain("林同事");
  expect(items()).toContain("协作小助手");
  expect(items()).not.toMatch(/我的主助手|私人助手|重复助手/);
  const plus = async () =>
    act(async () => host.querySelector<HTMLElement>('[aria-label="发起会话"]')!.click());
  await plus();
  expect(host.querySelector(picker)?.textContent).toBe(enterprise.name);
  const dismissDraft = async (label: string) => {
    await vi.waitFor(async () => {
      await act(flush);
      expect(document.querySelector(`[role="dialog"] input[aria-label="${label}"]`)).toBeTruthy();
    });
    const dialog = document.querySelector('[role="dialog"]')!;
    if (label === "搜索同事") {
      expect(dialog.textContent).toContain("林同事");
      expect(dialog.textContent).not.toMatch(/联络群|协作小助手/);
    }
    await act(async () =>
      [...dialog.querySelectorAll("button")].find((b) => b.textContent === "取消")!.click(),
    );
  };
  await click("发起私聊");
  await dismissDraft("搜索同事");
  await act(async () =>
    [...host.querySelectorAll("button")].find((b) => b.textContent === "同事")!.click(),
  );
  expect(items()).toContain("林同事");
  expect(items()).not.toMatch(/联络群|协作小助手/);
  await click("群");
  expect(items()).toContain("联络群");
  expect(items()).not.toMatch(/林同事|协作小助手/);
  expect(host.querySelector(picker)?.textContent).toBe(enterprise.name);
  await plus();
  await click("创建群");
  await dismissDraft("群名称");
  await click("群邀请与创建");
  await ready('[aria-label="群列表"]');
  expect(router.state.location.search).toBe("?group=&spaceId=company");
  const groups = request.mock.calls.filter(([url]) => url === "/api/torchling/groups");
  expect(groups.length).toBeGreaterThan(0);
  for (const [, init] of groups)
    expect(new Headers(init.headers).get("x-rakazo-space-id")).toBe("company");
  await click("公共/项目 Bot");
  expect(items()).toContain("协作小助手");
  expect(items()).not.toMatch(/林同事|联络群|私人助手/);
  await act(async () => host.querySelector<HTMLElement>(picker)!.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map((option) => option.textContent).sort()).toEqual(
    [enterprise.name, projectSpace.name].sort(),
  );
  expect(options.map((option) => option.textContent)).not.toContain(aiSpace.name);
  await act(async () =>
    options.find((option) => option.textContent === projectSpace.name)!.click(),
  );
  await ready(picker, "获准助手");
  expect(host.querySelector(picker)?.textContent).toBe(projectSpace.name);
  expect(prime).toHaveBeenLastCalledWith("project");
  await click("工作台");
  await ready('[aria-label="工作台会话"]', "我的主助手");
  expect(
    JSON.parse(sessionStorage.getItem("torchling:workspace-selection:member") ?? "{}").conversation,
  ).toEqual({ space: "home", bot: "b" });
});

it("selects the first usable collaboration space when the enterprise catalog is read-only", async () => {
  await start("/w/messages?spaceId=home&project=1", false, false, {
    spaces: [...directory.spaces, { ...enterprise, manager: false }, aiSpace, projectSpace],
  });
  await ready(picker);
  expect(host.querySelector(picker)?.textContent).toBe(projectSpace.name);
  expect(prime.mock.calls).toEqual([["project"]]);
});

it("never lists a private AI organization in the messages SpaceSwitcher", async () => {
  await start("/w/messages?spaceId=team&project=1", false, false, {
    spaces: [...directory.spaces, enterprise, projectSpace, aiSpace],
  });
  await ready(picker);
  expect(host.querySelector(picker)?.textContent).not.toBe(aiSpace.name);
  await act(async () => host.querySelector<HTMLElement>(picker)!.click());
  const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
  expect(options.map((option) => option.textContent)).not.toContain(aiSpace.name);
  expect(router.state.location.search).not.toContain("spaceId=team");
});

const newcomer = {
  spaces: [
    { id: "home", kind: "private", name: "私人空间" },
    { ...enterprise, manager: false },
  ],
  people: [member, { id: "peer", name: "林同事" }],
  publicBots: [
    { id: "public", name: "协作小助手" },
    { id: "b", name: "我的主助手" },
    { id: "hidden", name: "私人助手", scope: "private" },
  ],
};
const groupHint = "暂无可用的协作空间，加入企业共享空间或项目后可使用群聊";

function expectAccountScope(sharedGroup = false) {
  expect(prime).not.toHaveBeenCalled();
  expect(host.textContent).not.toMatch(/私人空间|我的主助手|私人助手/);
  if (sharedGroup) {
    expect(host.querySelector(picker)?.textContent).toBe(enterprise.name);
    expect(router.state.location.search).toBe("?group=&spaceId=company");
  } else {
    expect(host.querySelector(picker)).toBeNull();
    expect(host.textContent).not.toContain("所在空间");
    expect(router.state.location.search).not.toContain("spaceId");
  }
  for (const [url, init] of request.mock.calls) {
    if (url === "/api/v1/torchling/torchlink/status") {
      // MailKeepAlive always binds the personal mailbox to the private home.
      expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("home");
      continue;
    }
    if (url === "/api/torchling/schedule/events/reminders") {
      expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("company");
      continue;
    }
    if (url === "/api/torchling/groups" || url === "/api/torchling/groups/candidates") {
      expect(new Headers(init?.headers).get("x-rakazo-space-id")).toBe("company");
      continue;
    }
    if (url !== "/api/torchling/groups/inbox")
      expect(url).not.toMatch(/\/torchling\/groups|\/bot-access\/projects/);
    expect(new Headers(init?.headers).has("x-rakazo-space-id"), url).toBe(false);
  }
  expect(localStorage.getItem("rakazo:space-id")).toBe("home");
}

it.each(["/w/messages", "/w/messages?spaceId=home"])(
  "keeps coworker and public Bot chats available without a collaboration space at %s",
  async (path) => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    localStorage.setItem("rakazo:space-id", "home");
    await start(path, false, false, newcomer);
    await ready(list, "协作小助手");
    expect(host.querySelector(list)?.textContent).toContain("林同事");
    expect(host.textContent).not.toContain(groupHint);
    expect(
      request.mock.calls
        .filter(([url]) => url.startsWith("/api/torchling/groups"))
        .map(([url]) => url),
    ).toEqual(["/api/torchling/groups/inbox"]);
    expectAccountScope();
    await click("同事");
    await click("林同事");
    await ready('[aria-label="消息内容"]', "和林同事开始对话");
    expect(router.state.location.search).toBe("?person=peer");
    await click("置顶");
    await vi.waitFor(async () => {
      await act(flush);
      expect(request.mock.calls.some(([url]) => url.endsWith("/dialogues/settings/save"))).toBe(
        true,
      );
    });
    await click("公共/项目 Bot");
    await click("协作小助手");
    await ready('[data-private-chat="public"]');
    expect(router.state.location.search).toBe("?bot=public");
    expectAccountScope();
    await click("群");
    await ready(list, "联络群");
    expect(host.textContent).toContain("群邀请与创建");
    expectAccountScope();
    await click("全部");
    expect(host.textContent).not.toContain(groupHint);
    await act(async () => host.querySelector<HTMLElement>('[aria-label="发起会话"]')!.click());
    await click("创建群");
    await vi.waitFor(() =>
      expect(document.querySelector('[role="dialog"] [aria-label="群名称"]')).toBeTruthy(),
    );
    expect(request.mock.calls.some(([url]) => url === "/api/torchling/groups/candidates")).toBe(
      true,
    );
    await act(async () =>
      [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
        .find((button) => button.textContent === "取消")!
        .click(),
    );
    expect(host.querySelector(list)?.textContent).toContain("协作小助手");
    expectAccountScope();
    await click("全部");
    expect(host.textContent).not.toContain(groupHint);
  },
);

it("keeps account content search unscoped after a private workbench group link", async () => {
  localStorage.setItem("rakazo:space-id", "home");
  await start("/w/messages?spaceId=home&group=", false, false, newcomer);
  await ready('[aria-label="群列表"]', "联络群");
  expectAccountScope(true);
  await click("全部");
  const input = host.querySelector<HTMLInputElement>('[aria-label="搜索会话"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "agenda",
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await ready(list, "助手日程");
  expect(host.querySelector(list)?.textContent).toContain("同事日程");
  expectAccountScope();
});

it.each([true, false])(
  "rejects a revoked group even with enterprise access %s",
  async (manager) => {
    await start("/w/messages?spaceId=revoked&group=old", manager, false, {
      spaces: [...directory.spaces, { ...enterprise, manager }],
    });
    await ready('a[href="/w/space/all"]', "当前空间不可用");
    expect(prime).not.toHaveBeenCalled();
    expect(host.querySelector(list)).toBeNull();
  },
);

it("switches through the server main bot without losing the conversation or the shell", async () => {
  await start("/w/messages?bot=part&spaceId=home", true, false, {
    spaces: [...directory.spaces, enterprise],
  });
  await ready('[data-private-chat="part"]');
  await click("公共/项目 Bot");
  expect(host.querySelector(picker)?.textContent).toBe(enterprise.name);
  const nav = host.querySelector(rail);
  expect(host.querySelector('[aria-label="4 条未读"]')).toBeTruthy();
  expect(host.querySelector('a[href^="/w/workbench"]:not(nav a)')).toBeNull();
  await click("工作台");
  await ready('[data-embedded="true"]');
  expect(router.state.location.pathname).toBe("/w/workbench");
  expect(prime).toHaveBeenCalledTimes(1);
  const list = host.querySelector('[aria-label="工作台会话"]')?.textContent;
  expect(list).not.toContain("全员助手");
  expect(list).not.toContain("指定助手");
  expect(list).not.toContain("项目助手");
  expect(host.querySelectorAll('[aria-label^="账户菜单"]')).toHaveLength(1);
  const account = host.querySelector<HTMLButtonElement>('[aria-label^="账户菜单"]');
  expect(account?.title).toBeTruthy();
  expect(account?.getAttribute("aria-label")).toContain(account?.title);
  expect(account?.children).toHaveLength(1);
  expect(account?.querySelector("span.truncate")).toBeNull();
  await click("消息");
  await ready('[data-private-chat="part"]');
  expect(router.state.location.search).toBe("?bot=part&spaceId=company");
  expect(host.querySelector(rail)).toBe(nav);
  expect(prime).toHaveBeenCalledTimes(2);
});

it("restores root colors after applying the generated workspace palette", async () => {
  const html = document.documentElement;
  const previous = html.style.getPropertyValue("--background");
  document.body.style.setProperty("--background", "teal");
  html.style.setProperty("--background", "navy", "important");
  html.style.setProperty("--card", "ivory");
  document.body.style.setProperty("--card", "seagreen");
  document.body.dataset.torchlingWorkspace = "prior";
  try {
    await start("/w/manage");
    await ready(rail);
    expect(html.style.getPropertyValue("--background")).toBe("teal");
    expect(html.style.getPropertyValue("--card")).toBe("seagreen");
    expect(document.body.dataset.torchlingWorkspace).toBe("v3");
    await act(async () => {
      await router.navigate("/portal/customer/p");
    });
    expect(html.style.getPropertyValue("--background")).toBe("navy");
    expect(html.style.getPropertyPriority("--background")).toBe("important");
    expect(html.style.getPropertyValue("--card")).toBe("ivory");
    expect(document.body.dataset.torchlingWorkspace).toBe("prior");
  } finally {
    delete document.body.dataset.torchlingWorkspace;
    document.body.style.removeProperty("--card");
    html.style.removeProperty("--card");
    document.body.style.removeProperty("--background");
    html.style.setProperty("--background", previous);
  }
});

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");
const bootstrap = new Function(
  "document",
  "navigator",
  "localStorage",
  "matchMedia",
  "location",
  read("../../public/theme.js"),
);

function boot(pathname: string, light = true) {
  bootstrap(
    document,
    navigator,
    localStorage,
    (query: string) => ({
      matches: light && query === "(prefers-color-scheme: light)",
      addEventListener: vi.fn(),
    }),
    { pathname },
  );
}

function installPalette() {
  const style = document.createElement("style");
  style.textContent = renderTokensCss() + read("./workspace.css");
  document.head.appendChild(style);
  return style;
}

function expectPalette(theme: "light" | "dark", ...nodes: HTMLElement[]) {
  const palette = theme === "light" ? torchlingLightTokens : torchlingDarkTokens;
  for (const node of nodes) {
    const styles = getComputedStyle(node);
    for (const key of Object.keys(palette) as (keyof typeof palette)[]) {
      expect(styles.getPropertyValue(cssVariableName(key)).trim(), key).toBe(
        palette[key].toLowerCase(),
      );
    }
    expect(styles.getPropertyValue("--glass-tint").trim()).toBe("var(--glass-fill)");
  }
}

it.each([
  ["/sign-in", null, true, "dark"],
  ["/portal/customer/p", null, true, "dark"],
  ["/", "light", false, "light"],
  ["/w/messages", "dark", true, "dark"],
  ["/portal/customer/p", "system", true, "light"],
  ["/portal/customer/p", "system", false, "dark"],
  ["/sign-in", "invalid", true, "dark"],
] as const)(
  "paints %s with preference %s on light system %s before mounting",
  async (path, stored, light, expected) => {
    const html = document.documentElement;
    const style = installPalette();
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
    try {
      if (stored) localStorage.setItem(UI_APPEARANCE_STORAGE_KEY, stored);
      boot(path, light);
      const palette = expected === "dark" ? torchlingDarkTokens : torchlingLightTokens;
      expect(html.dataset.theme).toBe(expected);
      expect(html.style.colorScheme).toBe(expected);
      expect(html.style.backgroundColor).toContain(palette.background.toLowerCase());
      expect(meta.content).toBe(palette.background.toLowerCase());
      expectPalette(expected, html);
      expect(document.querySelector("[data-torchling-workspace]")).toBeNull();
      expect(applyUiAppearance(getUiAppearancePreference(), light ? "light" : "dark")).toBe(
        expected,
      );
      expect(localStorage.getItem(UI_APPEARANCE_STORAGE_KEY)).toBe(stored);
      await start("/portal/customer/p");
      await ready('[data-customer-portal="closed"]');
      expect(request).not.toHaveBeenCalled();
      expectPalette(expected, html);
    } finally {
      style.remove();
      meta.remove();
    }
  },
);

it("keeps the dark first paint and permits a session change when storage is blocked", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("storage blocked");
  });
  boot("/w/manage");
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(applyUiAppearance()).toBe("dark");
  await start("/w/manage");
  await ready(rail);
  expect(setUiAppearance("light")).toBe("light");
  expect(document.documentElement.dataset.theme).toBe("light");
});

it("persists both rail choices across reload and keeps portals in step with public routes", async () => {
  const style = installPalette();
  const html = document.documentElement;
  try {
    boot("/w/manage");
    expect(applyUiAppearance()).toBe("dark");
    await start("/w/manage");
    await ready(rail);
    const toggle = host.querySelector<HTMLButtonElement>(
      `${rail} button[aria-label="切换明暗主题"]`,
    )!;
    expectPalette("dark", html, document.body);
    for (const theme of ["light", "dark"] as const) {
      await act(async () => toggle.click());
      expect(html.dataset.theme).toBe(theme);
      expect(getUiAppearancePreference()).toBe(theme);
      expect(localStorage.getItem(UI_APPEARANCE_STORAGE_KEY)).toBe(theme);
      expectPalette(theme, html, document.body);
      delete html.dataset.theme;
      boot("/w/manage", theme !== "light");
      expect(html.dataset.theme).toBe(theme);
      expect(applyUiAppearance()).toBe(theme);
    }
    await act(async () => {
      await router.navigate("/portal/customer/p");
    });
    await ready('[data-customer-portal="closed"]');
    expect(document.querySelector("[data-torchling-workspace]")).toBeNull();
    expectPalette("dark", html);
    expect(html.dataset.theme).toBe("dark");
  } finally {
    style.remove();
  }
});

it("follows OS changes only while system is explicitly selected", async () => {
  const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal("matchMedia", () => media);
  boot("/w/manage");
  await start("/w/manage");
  await ready(rail);
  const stop = watchSystemAppearance();
  try {
    const changed = media.addEventListener.mock.calls.at(-1)![1];
    changed();
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(setUiAppearance("system")).toBe("light");
    media.matches = false;
    changed();
    expect(document.documentElement.dataset.theme).toBe("dark");
    setUiAppearance("light");
    changed();
    expect(document.documentElement.dataset.theme).toBe("light");
  } finally {
    stop();
  }
});

it("honors an existing light root for body portals and drops workspace markers on exit", async () => {
  await start("/w/manage");
  await ready(rail);
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(document.body.dataset.torchlingWorkspace).toBe("v3");
  await act(async () => {
    await router.navigate("/portal/customer/p");
  });
  await ready('[data-customer-portal="closed"]');
  expect(document.querySelector("[data-torchling-workspace]")).toBeNull();
  expect(document.documentElement.dataset.theme).toBe("light");
  expect(host.querySelector(rail)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});

it("does not initialize a workspace when opening a customer URL directly", async () => {
  await start("/portal/customer/p?settings=models");
  await ready('[data-customer-portal="closed"]');
  expect(document.querySelector("[data-torchling-workspace]")).toBeNull();
  expect(request).not.toHaveBeenCalled();
  expect(prime).not.toHaveBeenCalled();
});

it("shows enterprise workflows without a workspace filter even from a scoped link", async () => {
  await start("/w/tasks/workflows?spaceId=stale", true);
  await ready('[data-testid="cross-workflows"]', "新建工作流");
  expect(host.textContent).toContain("跨组织工作流");
  expect(host.textContent).toContain(
    "此处管理跨组织协作流程图与跨空间授权；单个 AI 组织内部工作流请前往「工作台」顶部点「查看详情 ↗」查看",
  );
  expect(host.querySelector('[aria-label="所在空间"]')).toBeNull();
  expect(router.state.location.search).toBe("");
  expect(request.mock.calls.some(([url]) => String(url).endsWith("/workflow-drafts"))).toBe(false);
});
it.each(["/w/capability/workflows"])(
  "offers versions in a private workspace and defers reading runs until selected on %s",
  async (path) => {
    await start(path, true);
    await ready('[data-surface="embedded"] [data-testid="workflow-manager"]');
    expect(host.textContent).toContain("新建工作流");
    expect(host.textContent).toContain("版本与运行");
    const buttons = Array.from(host.querySelectorAll("button"), (b) => b.textContent);
    expect(buttons).not.toContain("启动");
    expect(buttons).not.toContain("发布此版本");
    expect(request.mock.calls.some(([url]) => String(url).includes("runs"))).toBe(false);
  },
);

it("keeps projects in draft mode and unlocks organization workflows for their owner", async () => {
  directory.spaces.push(
    { kind: "project", id: "project", name: "项目空间" },
    { kind: "ai-organization", id: "team", name: "试验组" },
  );
  try {
    await start("/w/capability/workflows?spaceId=project");
    await ready('[data-testid="workflow-manager"]', "仅支持草稿");
    expect(host.textContent).not.toContain("版本与运行");
    await act(async () => {
      await router.navigate("/w/capability/workflows?spaceId=team");
    });
    await ready('[data-testid="workflow-manager"]', "版本与运行");
    expect(host.querySelector('[aria-label="所在空间"]')?.textContent).toContain("试验组");
    const reads = request.mock.calls.filter(([url]) => String(url).endsWith("/workflow-drafts"));
    expect(new Headers(reads.at(-1)?.[1]?.headers).get("x-rakazo-space-id")).toBe("team");
    expect(host.querySelector('a[href="/w/capability/apps"]')).toBeTruthy();
  } finally {
    directory.spaces.splice(1);
  }
});

it("keeps the account harness independent of space selection", async () => {
  await start("/w/capability/harness");
  await ready('[data-surface="embedded"]');
  expect(host.textContent).toContain("设备绑定");
  expect(host.querySelector('[aria-label="所在空间"]')).toBeNull();
  expect(host.textContent).not.toContain("暂未启用");
  expect(host.textContent).not.toContain("OpenHands 仅经 Gateway 兼容");
  expect(host.querySelector('a[href*="openhands"]')).toBeNull();
  expect(request.mock.calls.some(([url]) => String(url).includes("openhands"))).toBe(false);
});

vi.mock("../pages/torchling/workflows/internal-gov/InternalWorkflowPage", () => ({
  InternalWorkflowPage: ({ spaceId, teamId }: { spaceId: string; teamId: string }) => (
    <div data-workflow={`${spaceId}/${teamId}`} />
  ),
}));

it("resolves a bare workflow against both roster and accessible AI spaces", async () => {
  directory.spaces.push(
    { kind: "project", id: "hidden", name: "项目" },
    { kind: "ai-organization", id: "allowed", name: "可见" },
    { kind: "ai-organization", id: "later", name: "另一组织" },
  );
  try {
    await start("/w/org/ai-workflow");
    await ready('[data-workflow="allowed/team"]');
    expect(router.state.location.search).toBe("?spaceId=allowed&orgId=team");
    await act(async () => router.navigate("/w/org/ai-workflow?spaceId=later&orgId=other"));
    await ready('[data-workflow="later/other"]');
    await act(async () => router.navigate("/w/org/ai-workflow?scope=personal_home&spaceId=home"));
    await ready('[role="status"]', "此工作流不可用");
    expect(host.querySelector("[data-workflow]")).toBeNull();
    expect(host.textContent).not.toContain("无权打开管理页面");
  } finally {
    directory.spaces.splice(1);
  }
});

it("offers creation routes for a bare workflow with no AI spaces", async () => {
  await start("/w/org/ai-workflow");
  await ready('[role="status"]', "暂无 AI 组织，可前往工作台或组织页创建");
  expect(host.querySelector('[role="status"] a[href="/w/org/ai-orgs"]')).toBeTruthy();
  expect(host.textContent).not.toContain("无权打开管理页面");
});

const aux = ["企业规范", "Bot 模板", "岗位模板", "AI 组织模板"];
vi.mock("../pages/torchling/org/TemplateLibraryShell", () => ({
  TemplateLibraryShell: ({ family }: { family: string }) => <div data-library={family} />,
}));
const labelsForOrg = ["企业组织", "AI 组织", "企业规范", "模板库"];
it.each(["pending", "error", "ready"])(
  "keeps the four primary links and all template groups when structure is %s",
  async (state) => {
    const loading = new Promise<never>(() => {});
    if (state === "error") vi.spyOn(console, "error").mockImplementation(() => {});
    structure.mockImplementation(({ uid, onOpenAux }) => {
      if (state === "pending") throw loading;
      if (state === "error") throw Error("structure unavailable");
      return (
        <div data-primary={uid}>
          {["企业组织", "AI组织", "AI岗位"].map((label) => (
            <button type="button" key={label}>
              {label}
            </button>
          ))}
          {onOpenAux &&
            aux.map((label) => (
              <button type="button" key={label}>
                {label}
              </button>
            ))}
        </div>
      );
    });
    await start("/w/org");
    await vi.waitFor(
      async () => {
        await act(flush);
        expect(
          host.querySelector('nav[aria-label="组织资料"]'),
          host.textContent ?? "",
        ).toBeTruthy();
        expect(structure).toHaveBeenCalled();
      },
      { timeout: 5000 },
    );
    if (state === "error") await ready('[role="alert"]');
    if (state === "ready") {
      await ready('[data-primary="member"]');
      expect(host.querySelectorAll("[data-primary] button")).toHaveLength(3);
    }
    expect(labels('nav[aria-label="组织资料"]')).toEqual(labelsForOrg);
    for (const [i, selector] of [
      '[data-library="norms"]',
      '[data-library="bot-templates"]',
      '[data-library="role-templates"]',
      '[data-library="ai-org-templates"]',
    ].entries()) {
      await click(i === 1 ? "模板库" : (aux[i] ?? "missing auxiliary link"));
      await ready(selector);
      expect(labels('nav[aria-label="组织资料"]')).toEqual(labelsForOrg);
      if (i > 0) expect(labels('nav[aria-label="模板分类"]')).toEqual(aux.slice(1));
    }
  },
);

it("opens the position deep link and keeps the active tab in sync through all six routes", async () => {
  structure.mockImplementation(() => <div data-primary="member" />);
  await start("/w/org/position-templates?source=bookmark");
  await ready('[data-library="role-templates"]');
  expect(router.state.location.search).toBe("?source=bookmark");
  const nav = 'nav[aria-label="组织资料"]';
  for (const [index, page] of [
    "structure",
    "ai-orgs",
    "norms",
    "bot-templates",
    "role-templates",
    "ai-org-templates",
  ].entries()) {
    const link =
      index <= 3
        ? host.querySelectorAll<HTMLAnchorElement>(`${nav} a`)[index]!
        : host.querySelectorAll<HTMLAnchorElement>('nav[aria-label="模板分类"] a')[index - 3]!;
    const path = link.getAttribute("href")!;
    await act(async () => link.click());
    await ready(`[data-org-page="${page}"]`);
    if (page === "ai-orgs") await ready('nav[aria-label="独立 Bot 目录"]');
    expect(host.querySelector(`${nav} a[aria-current="page"]`)?.textContent).toBe(
      labelsForOrg[Math.min(3, index)],
    );
    if (index >= 3)
      expect(
        host.querySelector('nav[aria-label="模板分类"] a[aria-current="page"]')?.textContent,
      ).toBe(aux[index - 2]);
    expect(router.state.location.pathname).toBe(path);
  }
});

it("shows four organization links without a duplicate norms button for admins", async () => {
  structure.mockImplementation(() => <div data-primary="member" />);
  await start("/w/org", true);
  await ready('[data-primary="member"]');
  const links = [...host.querySelectorAll('nav[aria-label="组织资料"] a')];
  expect(links.map((l) => l.textContent)).toEqual(labelsForOrg);
  expect(links.map((l) => l.getAttribute("href"))).toEqual([
    "/w/org",
    "/w/org/ai-orgs",
    "/w/org/norms",
    "/w/org/bot-templates",
  ]);
  expect(host.textContent).not.toContain("现行企业规范");
  expect(host.textContent).not.toContain("返回企业组织");
});

it("opens account settings outside chat and ignores a stale conversation and space", async () => {
  await start("/w/messages?person=local-user-1&spaceId=home", false, false, {
    spaces: [...directory.spaces, projectSpace],
  });
  await ready('[aria-label="搜索会话"]');
  await act(async () => {
    await router.navigate(
      "/w/settings/account?person=local-user-1&spaceId=private-local-user-0&settings=general",
    );
  });
  await ready('main [aria-label="账户名称"]', "Change password");
  expect(host.textContent).toContain("个人资料");
  expect(host.querySelector('[aria-label="搜索会话"]')).toBeNull();
  expect(host.querySelector(`${rail} [aria-current="page"]`)).toBeNull();
  expect(host.querySelector("[data-private-chat]")).toBeNull();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(host.textContent).not.toMatch(/绑定手机|敬请期待/);
  expect(host.querySelector(`${rail} a[aria-label="炬灵消息"]`)?.getAttribute("href")).toBe(
    "/w/messages?person=local-user-1&spaceId=project",
  );
  await click("通用");
  expect(router.state.location.pathname).toBe("/w/settings/general");
  expect(router.state.location.search).toBe("");
});

it("routes to one connected calendar and one read-only mailbox, each with a single reader", async () => {
  const unique = (selector: string) => {
    expect(host.querySelectorAll(selector), selector).toHaveLength(1);
    return host.querySelector<HTMLElement>(selector)!;
  };
  await start("/w/calendar");
  await ready('[role="checkbox"][aria-label="小组"]');
  expect(unique('[aria-label="搜索日程"]').closest("header")?.textContent).toContain("日程");
  unique("header");
  unique('[aria-label="迷你月历"]');
  expect(host.textContent).toContain("小组周会");
  await act(async () => unique('[role="checkbox"][aria-label="小组"]').click());
  expect(host.textContent).not.toContain("小组周会");
  for (const label of ["周", "日"]) {
    const tab = [...host.querySelectorAll<HTMLElement>('[role="tab"]')].find(
      (t) => t.textContent === label,
    );
    await act(async () => tab!.click());
    await ready(`[aria-label="${label}视图"] section`, "工作提醒");
    expect(host.textContent).not.toContain("小组周会");
  }
  await click("邮件");
  await ready('[aria-label="1 封未读"]');
  expect(host.querySelector('[aria-label="邮件工具"]')).toBeNull();
  expect(host.textContent).toContain("当前邮箱为只读");
  const search = unique('[aria-label="搜索邮件"]');
  expect(search.closest("header")?.textContent).toContain("邮件");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "方案");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("方案");
  expect(host.textContent).not.toContain("邀请");
  const reads = request.mock.calls
    .map(([url]) => String(url))
    .filter((url) => url.includes("/connected/"));
  expect(reads).toHaveLength(6);
  expect(new Set(reads).size).toBe(6);
});

it.each(["/w/workbench?privateBot=part", "/w/workbench?bot=part", "/w/workbench/part"])(
  "does not mount a private conversation for %s",
  async (path) => {
    await start(path);
    await ready('[role="status"]', "请在消息");
    expect(host.querySelector("[data-embedded]")).toBeNull();
    expect(host.querySelector("[data-private-chat]")).toBeNull();
  },
);

it("allows /w/workbench?publicBot=<id> to mount the embedded workbench in place", async () => {
  await start("/w/workbench?publicBot=all");
  await ready("[data-embedded]");
  expect(host.querySelector("[data-embedded]")).toBeTruthy();
  expect(host.textContent).not.toContain("请在消息");
  expect(router.state.location.pathname + router.state.location.search).toBe(
    "/w/workbench?publicBot=all",
  );
});

it("shows a gentle Chinese empty state instead of falling back to messages for /w/docs/nonexistent-qa-948", async () => {
  await start("/w/docs/nonexistent-qa-948");
  await ready('a[href="/w/space/all"]', "找不到该文档，可能已被删除或您暂无访问权限");
  expect(router.state.location.pathname).toBe("/w/docs/nonexistent-qa-948");
  expect(host.querySelector('a[href="/w/space/all"]')?.textContent).toBe("返回微盘");
  expect(host.querySelector('a[href="/w/workbench"]:not(nav a)')?.textContent).toBe("返回工作台");
  expect(host.textContent).not.toContain("正在打开空间");
  expect(host.querySelector(list)).toBeNull();
});

it("renders /w/docs XSS-like invalid docId as plain text fallback without executing markup", async () => {
  const payload = "/w/docs/%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E";
  await start(payload);
  await ready('a[href="/w/space/all"]', "找不到该文档，可能已被删除或您暂无访问权限");
  expect(router.state.location.pathname).toBe(payload);
  expect(host.querySelector("img[onerror], script")).toBeNull();
  expect(host.innerHTML).not.toContain("onerror=");
});

it("R2-D-MOB-01 & R2-D-MOB-02 collapse the 54px rail to a bottom bar on <768px, keep tasks tabs single-row scrollable, and hide duplicate mail empty pane", async () => {
  await start("/w/tasks/list");
  await ready('nav[aria-label="任务分类"]');

  const frame = host.querySelector(".torch-app-frame")!;
  expect(frame.className).toContain("flex-col");
  expect(frame.className).toContain("md:flex-row");

  const primaryNav = host.querySelector(rail)!;
  expect(primaryNav.getAttribute("data-mobile-nav")).toBe("bottom");
  expect(primaryNav.className).toContain("order-2");
  expect(primaryNav.className).toContain("w-full");
  expect(primaryNav.className).toContain("flex-row");
  expect(primaryNav.className).toContain("md:order-none");
  expect(primaryNav.className).toContain("md:w-[68px]");
  expect(primaryNav.className).toContain("md:flex-col");

  const tasksNav = host.querySelector('nav[aria-label="任务分类"]')!;
  const list = tasksNav.querySelector('a[aria-current="page"]')!;
  expect(list.querySelector(".md\\:hidden")?.textContent).toBe("待办列表");
  expect(list.querySelector(".hidden.md\\:inline")?.textContent).toBe("任务");
  expect(tasksNav.className).toContain("max-md:flex-nowrap");
  expect(tasksNav.className).toContain("max-md:overflow-x-auto");
  expect(tasksNav.className).not.toContain("max-md:flex-wrap");

  const css = read("./workspace.css");
  const mobileMedia = css.slice(css.indexOf("@media (width < 48rem)"));
  expect(mobileMedia).toContain("width: 100%;");
  expect(mobileMedia).not.toContain("width: 3.375rem;");
  expect(mobileMedia).toContain('[data-mail-workspace] [aria-label="邮件阅读区"]:not(:has(h2))');
  expect(mobileMedia).toContain("min-height: auto;");
});

it("R2-D-MOB-01 folds workbench ChatHeader secondary actions into a mobile more popover without breaking desktop layout", async () => {
  const onTogglePanel = vi.fn();
  const onCall = vi.fn();
  const chatAreaSrc = read("./workbench/chat-area.tsx");
  expect(chatAreaSrc).toContain("sm:[&_[data-testid=workbench-bot-identity]+div]:max-w-none");
  expect(chatAreaSrc).not.toMatch(
    /(^|\s)\[&_\[data-testid=workbench-bot-identity\]\+div\]:max-w-none/,
  );

  const localHost = document.body.appendChild(document.createElement("div"));
  const localRoot = createQueryRoot(localHost);
  try {
    await act(async () =>
      localRoot.render(
        <QueryUserProvider value="member">
          <MemoryRouter>
            <ChatHeader
              embeddedActions={<span>治理</span>}
              inGroup={false}
              active={
                { id: "main-bot", spaceId: "home", name: "私人主助手", color: BOT_COLORS[0] } as Bot
              }
              activeGroup={undefined}
              activeSnapshot={null}
              phoneCallsEnabled
              meetingsEnabled={false}
              voiceReady
              inCall={false}
              panelOpen={false}
              onOpenNavigation={vi.fn()}
              onTogglePanel={onTogglePanel}
              onCall={onCall}
            />
          </MemoryRouter>
        </QueryUserProvider>,
      ),
    );
    const moreBtn = localHost.querySelector<HTMLButtonElement>(
      '[data-testid="chat-header-more-trigger"]',
    )!;
    const secondary = localHost.querySelector<HTMLElement>(
      '[data-testid="chat-header-secondary-actions"]',
    )!;
    expect(moreBtn).toBeTruthy();
    expect(moreBtn.className).toContain("sm:hidden");
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    expect(secondary.getAttribute("data-mobile-open")).toBe("false");
    expect(secondary.className).toContain("max-sm:hidden");
    expect(secondary.className).toContain("sm:flex");

    await act(async () => moreBtn.click());
    expect(moreBtn.getAttribute("aria-expanded")).toBe("true");
    expect(secondary.getAttribute("data-mobile-open")).toBe("true");
    expect(secondary.className).toContain("max-sm:absolute");
    expect(secondary.className).toContain("max-sm:flex");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(moreBtn.getAttribute("aria-expanded")).toBe("false");
    expect(secondary.getAttribute("data-mobile-open")).toBe("false");
  } finally {
    await act(async () => localRoot.unmount());
    localRoot.queryClient.clear();
    localHost.remove();
  }
});

it("keeps ActiveSpace mounted across route switches under the same uid", async () => {
  const shell = read("./TorchlingAppShell.tsx");
  expect(shell).toContain("<ActiveSpace key={data.uid}>");
  expect(shell).toContain("<ErrorBoundary resetKey={route} fallback={<SectionLoadFailed />}>");
  expect(shell).not.toContain("<ErrorBoundary key={route}");
  expect(shell).not.toContain('section === "workbench" ? "workbench" : activeSpaceId');

  const spaces = [...directory.spaces, { id: "project", kind: "project" as const, name: "项目" }];
  await start("/w/space/board?spaceId=home", false, false, { spaces });
  await ready("[data-board]");
  expect(prime).toHaveBeenCalledTimes(1);
  await act(async () => {
    await router.navigate("/w/workbench");
  });
  await ready("[data-embedded]");
  await act(async () => {
    await router.navigate("/w/space/board?spaceId=home");
  });
  await ready("[data-board]");
  expect(prime).toHaveBeenCalledTimes(1);
});

it("rebuilds ActiveSpace when the signed-in uid changes", async () => {
  const shell = read("./TorchlingAppShell.tsx");
  expect(shell).toContain("<ActiveSpace key={data.uid}>");
  await start("/w/space/board?spaceId=home");
  await ready("[data-board]");
  expect(prime).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  router.dispose();
  prime.mockClear();
  prime.mockImplementation(async (spaceId: string) => ({ me: { spaceId, userId: "other" } }));
  request.mockImplementation(async (url: string) => {
    if (url === "/api/auth/account-security") return new Response(null, { status: 404 });
    if (url === "/api/v1/torchling/torchlink/status") return new Response(null, { status: 404 });
    if (url.startsWith("/api/v1/torchling/connected/")) return connectedResponse(url);
    if (url === "/api/v1/torchling/workspaces")
      return Response.json({ ...directory, uid: "other" });
    if (url === "/api/v1/torchling/file-spaces/overview")
      return Response.json({ uid: "other", spaces: [] });
    throw Error(`Unexpected request ${url}`);
  });
  root = createQueryRoot(host);
  router = createMemoryRouter(
    [
      {
        element: <TorchlingAppShell uid="other" />,
        children: [{ path: "/w/:section/*", element: <TorchlingHome /> }],
      },
    ],
    { initialEntries: ["/w/space/board?spaceId=home"] },
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value="other">
        <RouterProvider router={router} />
      </QueryUserProvider>,
    ),
  );
  await ready("[data-board]");
  expect(prime).toHaveBeenCalled();
  prime.mockImplementation(async (spaceId: string) => ({ me: { spaceId, userId: "member" } }));
});

it("fails closed when returning from the workbench after the selected space drifted", async () => {
  prime.mockImplementation(async (spaceId: string) => ({ me: { spaceId, userId: "member" } }));
  const spaces = [...directory.spaces, { id: "project", kind: "project" as const, name: "项目" }];
  await start("/w/space/board?spaceId=home", false, false, { spaces });
  await ready("[data-board]");
  await act(async () => {
    await router.navigate("/w/workbench");
  });
  await ready("[data-embedded]");
  localStorage.setItem("rakazo:space-id", "project");
  await act(async () => {
    await router.navigate("/w/space/board?spaceId=home");
  });
  await ready("[data-board]");
  expect(localStorage.getItem("rakazo:space-id")).toBe("home");
  expect(host.querySelector("[data-board]")).toBeTruthy();
});
