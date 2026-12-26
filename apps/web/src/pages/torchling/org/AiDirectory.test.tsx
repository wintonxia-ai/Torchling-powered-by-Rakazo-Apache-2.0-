// @vitest-environment jsdom
import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../../lib/query/query";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { AiDirectory } from "./AiDirectory";
import { NormFallback } from "./CurrentNorm";
import type { Instance, Publication, Team } from "./studio";
import { roleName } from "./studio";

const workspace = vi.hoisted(() => ({ admin: true }));
vi.mock("../../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({
    data: {
      uid: "user",
      admin: workspace.admin,
      spaces: [
        { id: "home", kind: "private" },
        { id: "project", kind: "project" },
      ],
    },
    refreshDirectory: async () => {},
  }),
}));
vi.mock("../../../shell-v3/workbench/OrgCreator", () => ({
  OrgCreator: () => null,
}));
vi.mock("./BotCenter", () => ({
  BotOverlay: () => null,
  useOpenBot: () => () => {},
}));
vi.mock("./PublicTemplateDetail", () => ({ Configuration: () => null }));
vi.mock("../workflows/internal-gov", () => ({ InternalGovernance: () => null }));
vi.mock("../ledger/LinkedBots", () => ({ LinkedBots: () => null }));

const blank: Instance = {
  id: "notes",
  kind: "private",
  name: "助手",
  color: "",
  main: false,
  space: "home",
  edit: true,
  team: null,
  pending: false,
  roles: [],
  positionRevision: 0,
  subject: null,
};
it("distinguishes a personal assistant, general assistance and confirmed positions", () => {
  expect(roleName(blank)).toBe("通用协助");
  expect(roleName({ ...blank, main: true })).toBe("主 Bot · 私人主助手");
  expect(roleName({ ...blank, roles: ["ROLE-003"] })).not.toBe("通用协助");
  expect(roleName({ ...blank, kind: "public" })).toBe("公共服务岗");
  expect(roleName({ ...blank, kind: "project" })).toBe("项目服务岗");
});
it("uses active appointment names even for a read-only visitor", () => {
  for (const kind of ["project", "public"] as const)
    expect(
      roleName({
        ...blank,
        kind,
        edit: false,
        roles: ["position/fixture"],
        roleNames: ["交付协调员"],
      }),
    ).toContain("交付协调员");
});
it("distinguishes a hidden role from a confirmed empty seat and a pending assignment", () => {
  expect(roleName({ ...blank, edit: false })).toBe("岗位未公开");
  const seat = { ...blank, kind: "team", team: "org" } as const;
  expect(roleName(seat)).toBe("待配置岗位");
  expect(roleName({ ...seat, edit: false })).toBe("岗位未公开");
  expect(roleName({ ...seat, pending: true })).toBe("待负责人确认");
});
it("only describes the system preset as active for verified empty management data", () => {
  const rendered = (publication: Publication | null | undefined, management: boolean) =>
    renderToStaticMarkup(<NormFallback publication={publication} management={management} />);
  expect(rendered(null, true)).toContain("默认通用底线 v1.0（已生效·系统预设）");
  expect(rendered(null, false)).not.toContain("已生效");
  expect(rendered(undefined, true)).not.toContain("已生效");
  expect(rendered({ enabled: false } as Publication, true)).toContain("已停用");
});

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
  pausedAt: null,
};
const leader: Instance = {
  ...blank,
  id: "leader-1",
  kind: "team",
  name: "负责人",
  team: team.id,
  main: true,
};

let host: HTMLDivElement, root: ReturnType<typeof createQueryRoot>;
let pausedAt: string | null;
let evolutionInitState: "active" | "paused" | "dissolved" | undefined;
let teams: Team[];
let extraBots: Instance[];
const posts: object[] = [];

function hrefOf(url: RequestInfo | URL) {
  return typeof url === "string" ? url : url instanceof Request ? url.url : String(url);
}

async function until(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(flush);
    assertion();
  });
}

function menuButton(label: string) {
  return Array.from(document.querySelectorAll("button,[role='menuitem']")).find(
    (node) => node.textContent?.trim() === label,
  ) as HTMLElement | undefined;
}

beforeEach(() => {
  workspace.admin = true;
  pausedAt = null;
  evolutionInitState = "active";
  teams = [{ ...team }];
  extraBots = [];
  posts.length = 0;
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
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    const href = hrefOf(url);
    if (href.includes("/linked-public-bots")) return Response.json({ items: [] });
    if (href.includes("/ai-organizations") && !init?.body)
      return Response.json({
        items: teams.map((item) => ({
          id: item.id,
          pausedAt,
          kind: item.kind,
          isDefault: item.isDefault,
        })),
        evolutionInitState,
        templates: [],
      });
    const request = JSON.parse(String(init?.body ?? "{}")) as {
      action?: string;
      id?: string;
    };
    posts.push(request);
    switch (request.action) {
      case "roster":
        return Response.json({
          bots: [
            ...teams.map((item) => ({
              ...leader,
              id: item.leader,
              team: item.id,
              name: item.leader === leader.id ? leader.name : "负责人",
            })),
            ...extraBots,
          ],
          teams,
          evolutionInitState,
        });
      case "catalogV2":
      case "catalog":
        return Response.json({ items: [], platform: [] });
      case "pause": {
        const current = teams.find((item) => item.id === request.id);
        pausedAt = "2026-12-24T08:00:00.000Z";
        teams = teams.map((item) =>
          item.id === request.id ? { ...item, pausedAt, revision: item.revision + 1 } : item,
        );
        if (current?.kind === "evolution" || current?.isDefault) evolutionInitState = "paused";
        return Response.json({
          id: request.id,
          revision: (current?.revision ?? 3) + 1,
          pausedAt,
        });
      }
      case "resume": {
        const current = teams.find((item) => item.id === request.id);
        pausedAt = null;
        teams = teams.map((item) =>
          item.id === request.id ? { ...item, pausedAt: null, revision: item.revision + 1 } : item,
        );
        if (current?.kind === "evolution" || current?.isDefault) evolutionInitState = "active";
        return Response.json({
          id: request.id,
          revision: (current?.revision ?? 4) + 1,
          pausedAt: null,
        });
      }
      case "archive_preview":
        return Response.json({
          teamId: team.id,
          name: team.name,
          isDefaultEvolution: true,
          activeBotCount: 2,
          linkedBotCount: 1,
          activeWorkflowCount: 3,
          openTaskStateCount: 4,
          warning: "解散后不会自动重建",
        });
      case "archive":
        evolutionInitState = "dissolved";
        teams = [];
        return Response.json({
          archived: true,
          teamId: team.id,
          spaceId: team.space,
          archivedBotIds: ["leader-1", "bot-2"],
          unlinkedBotIds: ["pub-1"],
          archivedAt: "2026-12-24T08:10:00.000Z",
          disabledWorkflows: 3,
          closedTaskStates: 4,
          evolutionInitState,
        });
      case "rebuild_evolution":
        evolutionInitState = "active";
        teams = [{ ...team, pausedAt: null }];
        return Response.json({ teamId: team.id, spaceId: team.space, evolutionInitState });
      default:
        throw Error(`Unexpected request ${href} ${String(request.action)}`);
    }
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

async function mount(path = `/w/org/ai-orgs?team=${team.id}`) {
  await act(async () =>
    root.render(
      <QueryUserProvider value="user">
        <MemoryRouter initialEntries={[path]}>
          <AiDirectory />
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
}

it("keeps project assistants out of both the enterprise branch and its selected list", async () => {
  extraBots = [
    { ...blank, id: "enterprise", name: "企业服务助手", kind: "public", space: "catalog" },
    { ...blank, id: "scoped", name: "项目助手甲", kind: "project", space: "project" },
    { ...blank, id: "legacy", name: "项目助手乙", kind: "public", space: "project" },
    {
      ...blank,
      ...{ serviceScope: "project" },
      id: "metadata",
      name: "项目助手丙",
      kind: "public",
      space: "catalog",
    },
  ];
  await mount("/w/org/ai-orgs?group=public");
  await until(() => expect(host.textContent).toContain("企业服务助手"));
  expect(host.querySelector("nav")?.textContent).toContain("企业服务助手");
  expect(host.textContent).not.toContain("项目助手");
});

it("passes avatarSet through directory avatars", async () => {
  extraBots = [
    {
      ...blank,
      id: "public-1",
      kind: "public",
      name: "蓝幽灵",
      color: "#00AFA0",
      avatarSet: "rakazo",
      space: "catalog",
    },
  ];
  await mount("/w/org/ai-orgs?team=public");
  await until(() => expect(host.textContent).toContain("蓝幽灵"));
  expect(host.querySelector(".torchling-avatar[data-avatar-role]")).toBeTruthy();
});

it("pauses and resumes a managed evolution organization and toggles the paused badge", async () => {
  await mount();
  await until(() => expect(host.textContent).toContain(team.name));
  expect(host.textContent).not.toContain("已暂停");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("暂停组织")).toBeTruthy());
  await act(async () => menuButton("暂停组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "pause")).toBe(true),
  );
  await until(() => expect(host.textContent).toContain("已暂停"));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("恢复运行")).toBeTruthy());
  await act(async () => menuButton("恢复运行")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "resume")).toBe(true),
  );
  await until(() => expect(host.textContent).not.toContain("已暂停"));
});

it("shows dissolve for the default evolution organization, preview then receipt", async () => {
  await mount();
  await until(() => expect(host.textContent).toContain(team.name));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("解散 AI 组织")).toBeTruthy());
  await act(async () => menuButton("解散 AI 组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "archive_preview")).toBe(true),
  );
  const dialog = () => document.querySelector('[role="alertdialog"],[role="dialog"]');
  await until(() => expect(dialog()?.textContent).toContain("涉及活跃 Bot 2 个"));
  expect(dialog()?.textContent).toContain("将解绑关联公共 Bot 1 个");
  expect(dialog()?.textContent).toContain("将停用工作流 3 个");
  expect(dialog()?.textContent).toContain("将关闭任务状态 4 个");
  expect(dialog()?.textContent).toContain("解散后不会在登录或升级时自动重建");
  const input = dialog()?.querySelector<HTMLInputElement>("#archive-team-name");
  expect(input).toBeTruthy();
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
  expect(dialog()?.textContent).toContain("已归档 Bot 2 个");
  expect(dialog()?.textContent).toContain("已解绑 Bot 1 个");
  expect(dialog()?.textContent).toContain("已停用工作流 3 个");
  expect(dialog()?.textContent).toContain("已关闭任务 4 个");
  expect(posts.some((item) => "action" in item && item.action === "archive")).toBe(true);
});

it("shows a manual rebuild entry after dissolve and never rebuilds on mount", async () => {
  evolutionInitState = "dissolved";
  teams = [];
  await mount("/w/org/ai-orgs");
  await until(() => expect(host.textContent).toContain("我的 AI 进化组织已解散，系统不会自动重建"));
  expect(menuButton("重新建立我的 AI 进化组织")).toBeTruthy();
  expect(posts.some((item) => "action" in item && item.action === "rebuild_evolution")).toBe(false);
  await act(async () => menuButton("重新建立我的 AI 进化组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "rebuild_evolution")).toBe(
      true,
    ),
  );
  const rebuild = posts.find(
    (item): item is { action: string; requestId: string } =>
      "action" in item && item.action === "rebuild_evolution",
  );
  expect(rebuild?.requestId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  );
});

it("pausing a custom organization keeps a dissolved evolutionInitState", async () => {
  const custom: Team = {
    id: "custom-1",
    space: "home",
    name: "交付小组",
    leader: "leader-c",
    edit: true,
    revision: 1,
    memberRevision: 1,
    isDefault: false,
    kind: "custom",
    pausedAt: null,
  };
  evolutionInitState = "dissolved";
  teams = [custom];
  pausedAt = null;
  await mount(`/w/org/ai-orgs?team=${custom.id}`);
  await until(() => expect(host.textContent).toContain(custom.name));
  expect(host.textContent).toContain("我的 AI 进化组织已解散，系统不会自动重建");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("暂停组织")).toBeTruthy());
  await act(async () => menuButton("暂停组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "pause")).toBe(true),
  );
  await until(() => expect(host.textContent).toContain("已暂停"));
  expect(host.textContent).toContain("我的 AI 进化组织已解散，系统不会自动重建");
  expect(
    root.queryClient.getQueryData<{ evolutionInitState?: string }>([
      "org-studio",
      "user",
      "home",
      "roster",
    ])?.evolutionInitState,
  ).toBe("dissolved");
});

it("lets a regular member pause, resume and dissolve their own private evolution organization", async () => {
  workspace.admin = false;
  await mount();
  await until(() => expect(host.textContent).toContain(team.name));
  expect(host.textContent).not.toContain("组织管理");
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("暂停组织")).toBeTruthy());
  expect(menuButton("解散 AI 组织")).toBeTruthy();
  expect(menuButton("负责人换任")).toBeUndefined();
  await act(async () => menuButton("暂停组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "pause")).toBe(true),
  );
  await until(() => expect(host.textContent).toContain("已暂停"));
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("恢复运行")).toBeTruthy());
  await act(async () => menuButton("恢复运行")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "resume")).toBe(true),
  );
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[aria-label="更多分组操作"]')?.click(),
  );
  await until(() => expect(menuButton("解散 AI 组织")).toBeTruthy());
  await act(async () => menuButton("解散 AI 组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "archive_preview")).toBe(true),
  );
});

it("lets a regular member rebuild their dissolved private evolution organization", async () => {
  workspace.admin = false;
  evolutionInitState = "dissolved";
  teams = [];
  await mount("/w/org/ai-orgs");
  await until(() => expect(host.textContent).toContain("我的 AI 进化组织已解散，系统不会自动重建"));
  expect(menuButton("重新建立我的 AI 进化组织")).toBeTruthy();
  await act(async () => menuButton("重新建立我的 AI 进化组织")?.click());
  await until(() =>
    expect(posts.some((item) => "action" in item && item.action === "rebuild_evolution")).toBe(
      true,
    ),
  );
});

it("hides lifecycle actions from a regular member on enterprise and non-owned organizations", async () => {
  workspace.admin = false;
  const enterprise: Team = {
    id: "ent-1",
    space: "shared",
    name: "企业交付组织",
    leader: "leader-e",
    edit: false,
    revision: 1,
    memberRevision: 1,
    isDefault: false,
    kind: "custom",
    pausedAt: null,
  };
  teams = [enterprise];
  await mount(`/w/org/ai-orgs?team=${enterprise.id}`);
  await until(() => expect(host.textContent).toContain(enterprise.name));
  expect(host.querySelector('[aria-label="更多分组操作"]')).toBeNull();
  expect(menuButton("暂停组织")).toBeUndefined();
  expect(menuButton("解散 AI 组织")).toBeUndefined();
});

it("does not expose another user's private organization in the member directory", async () => {
  workspace.admin = false;
  teams = [];
  await mount("/w/org/ai-orgs?team=foreign-1");
  await until(() => expect(host.textContent).toContain("无法访问此组织"));
  expect(host.querySelector('[aria-label="更多分组操作"]')).toBeNull();
  expect(menuButton("暂停组织")).toBeUndefined();
  expect(menuButton("重新建立我的 AI 进化组织")).toBeUndefined();
});

it("UX-2026-W2-0001 renders 8 distinct NexusOne public service bots with 2-line wrapping, full title tooltips, and responsive widened sidebar", async () => {
  const services = [
    "NexusOne 财务合规审计助手",
    "NexusOne 客户工单分诊助手",
    "NexusOne 合同条款初审助手",
    "NexusOne 采购比价核验助手",
    "NexusOne 研发发布值班助手",
    "NexusOne 行政资产台账助手",
    "NexusOne 差旅报销核对助手",
    "NexusOne 人力入职指引助手",
  ];
  extraBots = services.map((name, index) => ({
    ...blank,
    id: `nexus-pub-${index + 1}`,
    kind: "public",
    name,
    space: "shared",
    edit: false,
    roleNames: ["公共服务专员"],
  }));
  await mount("/w/org/ai-orgs?group=public");
  await until(() => expect(host.textContent).toContain(services[7]!));

  const nav = host.querySelector<HTMLElement>('nav[aria-label="独立 Bot 目录"]')!;
  expect(nav.className).toContain("w-full");
  expect(nav.className).toContain("md:w-[300px]");
  expect(nav.className).toContain("lg:w-[320px]");

  for (const serviceName of services) {
    const nameSpan = nav.querySelector<HTMLElement>(`span[title="${serviceName}"]`);
    expect(nameSpan).toBeTruthy();
    expect(nameSpan!.textContent).toBe(serviceName);
    expect(nameSpan!.className).toContain("line-clamp-2");
    expect(nameSpan!.className).toContain("break-words");
    expect(nameSpan!.className).not.toContain("truncate");
  }
});
