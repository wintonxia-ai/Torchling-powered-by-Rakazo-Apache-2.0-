// @vitest-environment jsdom

import { flush } from "@rakazo/core/test-async";
import { act } from "react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../lib/query/query";
import { createQueryRoot } from "../lib/query/query-root.test-support";
import { TorchlingHome } from "../pages/torchling/Home";
import { ExecutionPreview } from "../stage-a/live/Execution";
import { TorchlingAppShell } from "./TorchlingAppShell";

const { prime, desktop } = vi.hoisted(() => ({
  desktop: { active: false },
  prime: vi.fn(async (spaceId: string) => {
    if (spaceId === "team") throw Error("Organization bootstrap failed");
    return { me: { spaceId, userId: "member" } };
  }),
}));
vi.mock("../lib/bootstrap", () => ({
  primeSpaceBootstrap: prime,
  applyAccountCapabilities: vi.fn(),
  discardPrimedBootstrap: vi.fn(),
}));
vi.mock("../lib/query/follow-stream", () => ({ followStream: () => () => {} }));
vi.mock("../pages/torchling/account/AccountMenu", () => ({ AccountMenu: () => null }));
vi.mock("../pages/torchling/org/TemplateLibraryShell", () => ({
  TemplateLibraryShell: ({ family }: { family: string }) => (
    <div data-testid="library">{family}</div>
  ),
}));
vi.mock("../components/integrations/skills-dialog", () => ({ SkillsPanel: () => null }));
vi.mock("../pages/plugins/PluginsOverlay", () => ({ PluginsPanel: () => null }));
vi.mock("../pages/workflows/workflow-manager", () => ({ WorkflowManager: () => null }));
vi.mock("../pages/torchling/goals", () => ({ Goals: () => null }));
vi.mock("../pages/torchling/tasks", () => ({ TasksPage: () => null }));

vi.mock("../stage-a/runtime/bridge", () => ({ bridge: () => (desktop.active ? {} : undefined) }));
const uid = "member";
const memoryKey = "torchling:workspace-selection:member";
const memory = JSON.stringify({ module: "project", conversation: { space: "home" } });
const spaces = [
  { id: "home", kind: "private", name: "私人" },
  { id: "team", kind: "ai-organization", name: "技术组" },
  { id: "project", kind: "project", name: "临时项目" },
];
const bots = [
  ["private", "home", "personal"],
  ["private", "home", "secondary"],
  ["organization", "team", "engineering"],
].map(([category, spaceId, botId]) => ({
  spaceKind: category === "private" ? "private" : "ai-organization",
  spaceId,
  botId,
  name: botId,
  job: "测试",
  groupTitle: "技术组",
  color: "blue",
  avatar: "organic",
  revision: 0,

  binding: null,
}));
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let router: ReturnType<typeof createMemoryRouter>;
let visible: typeof spaces;
let account: string;
let headers: (string | null)[];
let forbidden: boolean;
const legacy = vi.fn();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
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
  desktop.active = false;
  visible = spaces;
  account = uid;
  forbidden = false;
  headers = [];
  sessionStorage.setItem(memoryKey, memory);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url === "/api/v1/torchling/workspaces")
      return Response.json({ uid: account, spaces: visible, people: [], bots: [], publicBots: [] });
    if (url === "/api/v1/torchling/stage-a/runtime") {
      headers.push(new Headers(init?.headers).get("x-rakazo-space-id"));
      if (forbidden) return Response.json({ error: "当前账号无权访问" }, { status: 403 });
      return Response.json({
        uid,
        bots,
        homeSpaceId: "home",
        runtimeAvailable: true,
        canMutate: true,
        readOnlyReason: null,
        limits: {
          pairedCount: 0,
          pairedLimit: 10,
          onlineCount: 0,
          onlineLimit: 8,
          onlineLimitReached: false,
        },
        nodes: [],
        retiredBots: [],
        partialErrors: [],
      });
    }
    if (/devices\/(harness|local-orca)/.test(url)) legacy();
    throw Error(`Unexpected request ${url}`);
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  root.queryClient.clear();
  host.remove();
  sessionStorage.removeItem(memoryKey);
  vi.unstubAllGlobals();
  expect(legacy).not.toHaveBeenCalled();
  vi.clearAllMocks();
});

async function open(path: string) {
  router = createMemoryRouter(
    [
      {
        element: <TorchlingAppShell uid={uid} />,
        children: [
          { path: "/w/:section/*", element: <TorchlingHome /> },
          { path: "/w/capability/preview", element: <ExecutionPreview botId="personal" /> },
        ],
      },
    ],
    { initialEntries: [path] },
  );
  await act(async () =>
    root.render(
      <QueryUserProvider value={uid}>
        <RouterProvider router={router} />
      </QueryUserProvider>,
    ),
  );
}
const rows = () =>
  Array.from(host.querySelectorAll("[data-harness-bot]"), (row) =>
    row.getAttribute("data-harness-bot"),
  );
async function until(check: () => void) {
  await vi.waitFor(
    async () => {
      await act(flush);
      check();
    },
    { timeout: 8000 },
  );
}
it.each(["permissions", "usage", "collaboration"])(
  "denies %s without waiting for a live snapshot",
  async (tab) => {
    root.queryClient.setQueryData(["torchling", "directory", uid], {
      uid,
      admin: true,
      spaces,
      people: [],
      bots: [],
      publicBots: [],
    });
    const socket = vi.fn();
    vi.stubGlobal("WebSocket", socket);
    vi.stubGlobal("fetch", async () =>
      Response.json(
        { uid, admin: false, spaces, people: [], bots: [], publicBots: [] },
        { headers: { "X-Torchling-Live": "pending" } },
      ),
    );
    await open(`/w/manage/${tab}`);
    await until(() => expect(host.textContent).toContain("当前账号无权打开管理页面"));
    expect(host.textContent).not.toContain("正在核对会话权限");
    expect(socket).not.toHaveBeenCalled();
    expect(prime).not.toHaveBeenCalled();
  },
);

async function expectCatalog() {
  await until(() => expect(rows()).toEqual(["personal", "secondary", "engineering"]));
  expect(host.textContent).not.toMatch(/OpenHands|Orca/);
  expect(headers).toEqual(["home"]);
  expect(prime).not.toHaveBeenCalled();
  expect(host.querySelector('[aria-label="所在空间"]')).toBeNull();
  expect(sessionStorage.getItem(memoryKey)).toBe(memory);
}
it.each([
  "",
  "?spaceId=",
  "?spaceId=missing",
  "?spaceId=home",
  "?spaceId=team",
  "?spaceId=project",
  "?spaceId=bad&spaceId=home",
])("F01 loads all managed Bots without bootstrapping a URL space for harness%s", async (search) => {
  await open(`/w/capability/harness${search}`);
  await expectCatalog();
});
it("F01 keeps all three rows on project revocation and fails closed on loss of home", async () => {
  await open("/w/capability/harness?spaceId=project");
  await expectCatalog();
  async function refreshWithout(id: string) {
    visible = visible.filter((space) => space.id !== id);
    await act(async () => {
      await root.queryClient.refetchQueries({ queryKey: ["torchling", "directory", uid] });
      await flush();
    });
  }
  await refreshWithout("project");
  expect(router.state.location.search).toBe("?spaceId=project");
  await expectCatalog();
  await refreshWithout("home");
  await until(() => expect(host.textContent).toContain("当前空间不可用"));
  expect(rows()).toHaveLength(0);
  expect(headers).toEqual(["home"]);
});
it("F01 does not expose a catalog for a different account", async () => {
  account = "another";
  await open("/w/capability/harness?spaceId=home");
  await until(() => expect(host.textContent).toContain("工作空间不可用"));
  expect(headers).toEqual([]);
  expect(rows()).toHaveLength(0);
});
it("F01 discards previous rows when the catalog refuses the account", async () => {
  await open("/w/capability/harness");
  await expectCatalog();
  forbidden = true;
  await act(async () => {
    await root.queryClient.refetchQueries({ queryKey: ["torchling", "harness", uid] });
    await flush();
  });
  await until(() => expect(host.textContent).toContain("当前账号无权管理"));
  expect(rows()).toHaveLength(0);
  expect(headers).toEqual(["home", "home"]);
});
it("replaces the templates landing URL with the Bot library and preserves its query", async () => {
  await open("/w/org/templates?q=design#catalog");
  await until(() =>
    expect(host.querySelector('[data-testid="library"]')?.textContent).toBe("bot-templates"),
  );
  expect(router.state.location).toMatchObject({
    pathname: "/w/org/bot-templates",
    search: "?q=design",
    hash: "#catalog",
  });
  expect(router.state.historyAction).toBe("REPLACE");
});

it.each(["skills", "apps"])("ignores unrelated URL space for account %s", async (tab) => {
  await open(`/w/capability/${tab}?spaceId=team`);
  await until(() => expect(host.querySelector('[aria-label="能力分类"]')).toBeTruthy());
  expect(prime).toHaveBeenCalledWith("home");
  expect(headers).toEqual([]);
  expect(sessionStorage.getItem(memoryKey)).toBe(memory);
});
it.each(["tasks/list", "tasks/workflows", "capability/workflows"])(
  "still blocks unavailable resource spaces for %s",
  async (route) => {
    await open(`/w/${route}?spaceId=gone`);
    await until(() => expect(host.textContent).toContain("当前空间不可用"));
    expect(prime).not.toHaveBeenCalled();
    expect(headers).toEqual([]);
  },
);

it.each(["harness?spaceId=team", "skills"])(
  "consumes a desktop pairing event once from %s",
  async (from) => {
    desktop.active = true;
    await open("/w/capability/" + from);
    await until(() => expect(host.querySelector('[aria-label="能力分类"]')).toBeTruthy());
    if (from.startsWith("harness")) await expectCatalog();
    await act(async () => {
      document.dispatchEvent(new Event("torchling-pair"));
      await flush();
    });
    await until(() => expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1));
    expect(router.state.location.pathname).toBe("/w/capability/harness");
    expect(router.state.location.search).toBe(from === "skills" ? "" : "?spaceId=team");
    expect(router.state.location.state).toBeNull();
    await act(async () =>
      document.querySelector<HTMLButtonElement>('[aria-label="关闭"]')?.click(),
    );
    await until(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  },
);
it("loads the execution preview using the account home only", async () => {
  await open("/w/capability/preview");
  await until(() => expect(host.textContent).toContain("尚未绑定"));
  expect(headers).toEqual(["home"]);
  expect(host.textContent).not.toMatch(/Orca|OpenHands/);
});
