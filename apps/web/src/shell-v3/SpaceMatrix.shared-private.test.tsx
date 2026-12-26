// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { queryClient } from "../lib/query/query";
import { SpaceModules } from "../pages/torchling/SpaceModules";
import type { Directory } from "./directory";
import { bindNavigationSession, navigationAccess } from "./navigation-cache";
import { SpaceMatrix } from "./SpaceMatrix";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const readSrc = (file: string) => readFileSync(path.join(rootDir, file), "utf8");

let data: Directory;
let route = "space/all";
vi.mock("../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../lib/query/rpc")>()),
  withSpaceHeaders: (init: HeadersInit) => new Headers(init),
}));
vi.mock("./Embedded", () => ({
  Embedded: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("./workspace-context", () => ({
  useWorkspace: () => ({ data, activeSpaceId: "home", activity: {}, route }),
}));
vi.mock("../pages/auth/CompanyWorkspacesPage", () => ({ CompanyWorkspacesPage: () => null }));
vi.mock("../pages/shell/chat/BotSharedFiles", () => ({ BotSharedFiles: () => null }));
vi.mock("../pages/space/Artifacts", () => ({ ArtifactsPage: () => <div>私人文件内容</div> }));
vi.mock("../pages/torchling/ledger/ReadOnly", () => ({ TeamFiles: () => null }));
vi.mock("../pages/space/Board", () => ({ BoardPage: () => <div>看板主体</div> }));
vi.mock("../pages/space/KnowledgeSection", () => ({
  MemoryDocumentList: () => <div>知识库主体</div>,
}));
vi.mock("../pages/settings/UsageSettingsPanel", () => ({
  UsageSettingsPanel: () => <div>用量主体</div>,
}));
vi.mock("../pages/torchling/SpaceBudget", () => ({ SpaceBudget: () => <div>预算主体</div> }));

const request = vi.fn();
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const disk = (id: string, kind: string, name: string, native: string | null, used = 0) => ({
  id,
  kind,
  name,
  native,
  permission: "manage",
  authority: false,
  owner_access: true,
  used,
  quota: 1024,
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("fetch", request);
  request.mockReset();
  queryClient.clear();
  localStorage.clear();
  route = "space/all";
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  data = {
    uid: "u",
    admin: false,
    people: [],
    bots: [],
    publicBots: [],
    spaces: [
      { id: "home", name: "私人空间", kind: "private" },
      { id: "org-space", name: "我的 AI 进化组织", kind: "ai-organization" },
      { id: "proj", name: "项目甲", kind: "project" },
    ],
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  queryClient.clear();
  bindNavigationSession(null, null);
  vi.unstubAllGlobals();
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function catalogSpaces(legacyUsed = 0) {
  return [
    disk("co", "company", "企业盘", null),
    disk("pj", "project", "项目甲", "proj"),
    disk("priv-disk", "private", "私人空间", "home"),
    disk("legacy-disk", "ai-org", "我的 AI 进化组织", "org-space", legacyUsed),
  ];
}

function mockCatalog(legacyEntries: boolean, legacyUsed = 0) {
  request.mockImplementation(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body ?? "{}")) as { space?: string };
    if (String(url).endsWith("/catalog")) {
      return {
        ok: true,
        json: async () => ({
          uid: "u",
          org: "fixture",
          createCompany: false,
          spaces: catalogSpaces(legacyUsed),
        }),
      };
    }
    const rows =
      body.space === "legacy-disk" && legacyEntries
        ? [{ id: "old", name: "历史.txt", media: "text/plain", size: 1, folder: false }]
        : [];
    return { ok: true, json: async () => ({ rows, folders: [] }) };
  });
}

async function renderAt(entry: string, scope: string) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/w/space/:tab/:id?" element={<SpaceMatrix scope={scope} />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
}

it("keeps three hard-isolation cabins and nests private AI orgs in a dashed zone", async () => {
  mockCatalog(false);
  await renderAt("/w/space/all", "all");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("我的私人空间");
  });
  const tree = container.querySelector('[aria-label="空间范围"]');
  expect(tree?.textContent).toContain("企业公共空间");
  expect(tree?.textContent).toContain("项目公共空间");
  expect(tree?.textContent).toContain("我的私人空间");
  expect(tree?.textContent).not.toContain("AI 组织空间");
  expect(tree?.textContent).toContain("私人 AI 组织专区");
  expect(tree?.textContent).toContain("共用私人盘");
  expect(tree?.textContent).toContain("我的 AI 进化组织");
  expect(container.querySelector('[aria-label="私人 AI 组织专区"]')?.className).toContain(
    "border-dashed",
  );
});

it("binds microdisk files to the private disk UUID and modules to the org space id", async () => {
  mockCatalog(false);
  route = "space/private";
  await renderAt("/w/space/private?disk=priv-disk&orgSpaceId=org-space", "private");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("微盘文件");
  });
  expect(container.textContent).toContain("我的私人空间");
  expect(container.textContent).toContain("私人 AI 组织专区");
  expect(container.textContent).toContain("我的 AI 进化组织");
  expect(container.textContent).toContain("共用私人盘");
  const files = container.querySelector('[data-file-space-id="priv-disk"]');
  const board = [...container.querySelectorAll("a")].find((a) => a.textContent === "看板");
  expect(files?.getAttribute("href")).toContain("disk=priv-disk");
  expect(files?.getAttribute("href")).toContain("orgSpaceId=org-space");
  expect(board?.getAttribute("href")).toBe("/w/space/board?spaceId=org-space");
  expect(board?.getAttribute("data-org-space-id")).toBe("org-space");
  expect(board?.getAttribute("href")).not.toContain("priv-disk");
  const listed = request.mock.calls
    .filter(([url]) => String(url).endsWith("/list"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)).space);
  expect(listed).toContain("priv-disk");
  expect(listed.filter((id) => id === "priv-disk").length).toBeGreaterThan(0);
  expect(
    request.mock.calls.some(
      ([url, init]) =>
        String(url).endsWith("/list") &&
        JSON.parse(String((init as RequestInit).body)).space === "org-space",
    ),
  ).toBe(false);
});

it("opens the legacy ai-org route inside the private org zone without a dead end", async () => {
  mockCatalog(false);
  route = "space/ai-org/org-space";
  await renderAt("/w/space/ai-org/org-space", "ai-org");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("我的 AI 进化组织");
  });
  expect(container.textContent).toContain("微盘文件");
  expect(container.textContent).toContain("知识库记忆");
  expect(container.textContent).toContain("预算用量");
  expect(container.textContent).not.toContain("找不到该文档");
  const listed = request.mock.calls
    .filter(([url]) => String(url).endsWith("/list"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)).space);
  expect(listed).toContain("priv-disk");
});

it("shows a readonly history hint from catalog flags or listed entries, never from used bytes", async () => {
  mockCatalog(false, 4096);
  route = "space/private";
  await renderAt("/w/space/private?disk=priv-disk&orgSpaceId=org-space", "private");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("微盘文件");
  });
  expect(container.textContent).not.toContain("检测到历史组织盘文件");
  mockCatalog(true, 0);
  queryClient.clear();
  await act(async () => root.unmount());
  root = createRoot(container);
  await renderAt("/w/space/private?disk=priv-disk&orgSpaceId=org-space", "private");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("检测到历史组织盘文件");
  });
  const history = [...container.querySelectorAll("a")].find((a) => a.textContent === "只读回查");
  expect(history?.getAttribute("href")).toContain("disk=legacy-disk");
  expect(history?.getAttribute("href")).toContain("history=1");
});

it("removes the dead org-group chat button and workbench jump leftovers", () => {
  const directory = readSrc("src/pages/torchling/org/AiDirectory.tsx");
  expect(directory).not.toContain("组织群聊");
  expect(directory).not.toContain("/w/messages?spaceId=");
  expect(directory).toContain("进入工作台");
  expect(directory).not.toContain("仅本组可见");
  const skills = readSrc("src/pages/role-workbench/BotSkillControlPanel.tsx");
  expect(skills).toContain("embeddedInWorkbench");
  const workflow = readSrc(
    "src/pages/torchling/workflows/cross-org/EmbeddedInternalWorkflowView.tsx",
  );
  expect(workflow).not.toContain("/w/org/ai-orgs");
  expect(workflow).not.toContain("window.location.href");
});

function listedSpaces() {
  return request.mock.calls
    .filter(([url]) => String(url).endsWith("/list"))
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)).space as string);
}

it("does not probe leftover ai-org disks when opening company, project, or private disks", async () => {
  mockCatalog(true);
  await renderAt("/w/space/all", "all");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("我的私人空间");
  });
  expect(listedSpaces()).not.toContain("legacy-disk");
  queryClient.clear();
  await act(async () => root.unmount());
  root = createRoot(container);
  await renderAt("/w/space/company?disk=co", "company");
  await vi.waitFor(() => {
    expect(listedSpaces()).toContain("co");
  });
  expect(listedSpaces()).not.toContain("legacy-disk");
  queryClient.clear();
  await act(async () => root.unmount());
  root = createRoot(container);
  await renderAt("/w/space/project?disk=pj", "project");
  await vi.waitFor(() => {
    expect(listedSpaces()).toContain("pj");
  });
  expect(listedSpaces()).not.toContain("legacy-disk");
  queryClient.clear();
  await act(async () => root.unmount());
  root = createRoot(container);
  await renderAt("/w/space/private?disk=priv-disk", "private");
  await vi.waitFor(() => {
    expect(listedSpaces()).toContain("priv-disk");
  });
  expect(listedSpaces()).not.toContain("legacy-disk");
});

it("probes the matching leftover ai-org disk only after entering that private org view", async () => {
  mockCatalog(true);
  route = "space/private";
  await renderAt("/w/space/private?disk=priv-disk&orgSpaceId=org-space", "private");
  await vi.waitFor(() => {
    expect(listedSpaces()).toContain("legacy-disk");
  });
});

it("keeps history and org query params when clearing search on a readonly leftover disk", async () => {
  request.mockImplementation(async (url: string) => {
    if (String(url).endsWith("/catalog")) {
      return {
        ok: true,
        json: async () => ({
          uid: "u",
          org: "fixture",
          createCompany: false,
          spaces: catalogSpaces(0),
        }),
      };
    }
    return { ok: true, json: async () => ({ rows: [], folders: [] }) };
  });
  route = "space/ai-org";
  await act(async () =>
    root.render(
      <MemoryRouter
        initialEntries={["/w/space/ai-org?disk=legacy-disk&history=1&orgSpaceId=org-space&q=历史"]}
      >
        <Routes>
          <Route
            path="/w/space/:tab/:id?"
            element={
              <>
                <LocationProbe />
                <SpaceMatrix scope="ai-org" />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    ),
  );
  const clear = await vi.waitFor(() => {
    const button = [...container.querySelectorAll("button")].find(
      (node) => node.textContent === "清空搜索，恢复全部文件",
    );
    expect(button).toBeTruthy();
    return button!;
  });
  await act(async () => clear.click());
  await vi.waitFor(() => {
    const href = container.querySelector("[data-testid=location]")?.textContent ?? "";
    expect(href).toContain("history=1");
    expect(href).toContain("orgSpaceId=org-space");
    expect(href).not.toContain("q=");
  });
});

async function renderModules(tab: string, entry: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/w/space/:tab" element={<SpaceModules tab={tab} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    ),
  );
}

it("reports 403 when catalog uid does not match the workspace uid", async () => {
  bindNavigationSession("u", "fixture", 1);
  request.mockImplementation(async () => ({
    ok: true,
    json: async () => ({
      uid: "intruder",
      org: "fixture",
      createCompany: false,
      spaces: catalogSpaces(),
    }),
  }));
  route = "space/board";
  await renderModules("board", "/w/space/board?spaceId=org-space");
  await vi.waitFor(() => {
    expect(navigationAccess().blocked).toBe(403);
  });
});

it("keeps org module tabs usable when catalog fails and degrades only the files tab", async () => {
  request.mockImplementation(async (url: string) => {
    if (String(url).endsWith("/catalog")) {
      return { ok: false, status: 500, json: async () => ({ error: "请求未完成" }) };
    }
    return { ok: true, json: async () => ({ rows: [], folders: [] }) };
  });
  route = "space/board";
  await renderModules("board", "/w/space/board?spaceId=org-space");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("看板");
  });
  expect(container.textContent).toContain("知识库记忆");
  expect(container.textContent).toContain("预算用量");
  expect(container.textContent).toContain("看板主体");
  expect(container.textContent).not.toContain("正在读取共用私人盘");
  const knowledge = [...container.querySelectorAll("a")].find(
    (a) => a.textContent === "知识库记忆",
  );
  expect(knowledge?.getAttribute("href")).toBe("/w/space/knowledge?spaceId=org-space");
  const usage = [...container.querySelectorAll("a")].find((a) => a.textContent === "预算用量");
  expect(usage?.getAttribute("href")).toBe("/w/space/usage?spaceId=org-space");
  await act(async () => root.unmount());
  root = createRoot(container);
  await renderModules("files", "/w/space/files?spaceId=org-space");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("无法读取共用私人盘");
  });
  expect(container.textContent).toContain("重试");
  expect(container.textContent).toContain("看板");
  expect(container.textContent).toContain("知识库记忆");
  expect(container.textContent).toContain("预算用量");
});

it("renders artifacts inside the private org module surface", async () => {
  mockCatalog(false);
  route = "space/artifacts";
  await renderModules("artifacts", "/w/space/artifacts?spaceId=org-space");
  await vi.waitFor(() => {
    expect(container.textContent).toContain("私人文件内容");
  });
  expect(container.textContent).toContain("看板");
  expect(container.textContent).toContain("知识库记忆");
  expect(container.textContent).toContain("预算用量");
});
