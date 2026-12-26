// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Directory } from "../../shell-v3/directory";
import { phaseZero } from "../../shell-v3/runtime";
import { SpaceMatrix } from "../../shell-v3/SpaceMatrix";

let data: Directory;
vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  withSpaceHeaders: (init: HeadersInit) => new Headers(init),
}));
vi.mock("../../shell-v3/Embedded", () => ({
  Embedded: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../shell-v3/workspace-context", () => ({
  useWorkspace: () => ({ data, activeSpaceId: "home", activity: {}, route: "space/all" }),
}));
vi.mock("../auth/CompanyWorkspacesPage", () => ({ CompanyWorkspacesPage: () => null }));
vi.mock("../shell/chat/BotSharedFiles", () => ({ BotSharedFiles: () => null }));
vi.mock("../space/Artifacts", () => ({ ArtifactsPage: () => <div>私人文件内容</div> }));
const request = vi.fn();
let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("fetch", request);
  request.mockReset();
  localStorage.clear();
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
      { id: "ai", name: "组织空间", kind: "ai-organization" },
      { id: "depart", name: "受限部门", kind: "department" },
      { id: "client", name: "受限客户", kind: "customer" },
    ],
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
async function render(scope: string) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[`/w/space/${scope}`]}>
        <SpaceMatrix scope={scope} />
      </MemoryRouter>,
    ),
  );
}
function fixture(permission = "access", kind = "private") {
  request.mockImplementation(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const data = url.endsWith("/catalog")
      ? {
          uid: "u",
          org: "fixture",
          createCompany: false,
          spaces: [{ kind, name: "私人空间", id: "private", permission, quota: 1024, used: 2 }],
        }
      : {
          rows:
            body.view === "trash"
              ? [{ id: "doc", name: "已回收.txt", media: "text/plain", size: 1, folder: false }]
              : [],
          folders: [],
        };
    return { ok: true, json: async () => data };
  });
}
it("uses only the file catalog, never private chats or unsupported customer scopes", async () => {
  data.publicBots.push({ id: "source", name: "公共助手" });
  fixture();
  await render("all");
  expect(phaseZero.customerPortal).toBe(false);
  expect(container.textContent).not.toMatch(/受限部门|受限客户|公共助手|共享给我的/);
  expect(request.mock.calls.map((c) => c[0])).toEqual([
    "/api/v1/torchling/file-spaces/catalog",
    "/api/v1/torchling/file-spaces/list",
  ]);
  expect(container.textContent).toContain("私人空间");
  expect(container.querySelectorAll("button[aria-expanded]").length).toBeGreaterThan(3);
  expect(container.textContent).not.toMatch(/新建|上传|空间权限/);
  expect(container.querySelector('input[type="file"]')).toBeNull();
  expect(container.textContent).toContain("当前目录只读");
  expect(container.textContent).not.toContain("将文件拖到这里");
});
it("keeps an explicit legacy artifact URL separate from shared files", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/app/artifacts/id"]}>
        <Routes>
          <Route path="/app/artifacts/:artifactId" element={<SpaceMatrix scope="all" />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  expect(container.textContent).toContain("私人文件内容");
  expect(request).not.toHaveBeenCalled();
});
it.each(["private", "company", "project"])(
  "reuses the upload queue and document editor in an empty %s directory",
  async (kind) => {
    fixture("manage", kind);
    await render(kind);
    const card = container.querySelector('main section[role="status"]')!;
    expect(card.classList.contains("border-dashed")).toBe(true);
    const [upload, create] = card.querySelectorAll("button");
    expect(upload?.textContent).toBe("上传第一个文件");
    expect(create?.textContent).toBe("新建文档");
    const choose = vi.spyOn(
      container.querySelector<HTMLInputElement>('input[type="file"]')!,
      "click",
    );
    await act(async () => upload!.click());
    expect(choose).toHaveBeenCalledOnce();
    await act(async () => create!.click());
    expect(document.querySelector('input[aria-label="名称"]')).toBeTruthy();
  },
);

it("allows file management without regranting", async () => {
  fixture("manage");
  await render("all");
  expect(container.textContent).toContain("新建文件夹");
  expect(container.textContent).not.toContain("空间权限");
});
it.each(["access", "manage"])(
  "renders reversible trash and checks %s rights",
  async (permission) => {
    fixture(permission);
    await render("trash");
    expect(container.textContent).toContain("已回收.txt");
    expect(container.textContent?.includes("恢复")).toBe(permission === "manage");
    expect(container.textContent).not.toMatch(/永久删除|上传/);
  },
);
it.each(["recent", "trash"])("drops unknown disks from legacy %s links", async (scope) => {
  fixture();
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/space/" + scope + "?disk=stale&folder=old#x"]}>
        <Routes>
          <Route path="/w/space/board" element={<div>看板</div>} />
          <Route path="/w/space/:tab" element={<SpaceMatrix scope={scope} />} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  expect(container.textContent).toBe("看板");
  expect(request.mock.calls.map((c) => c[0])).toEqual(["/api/v1/torchling/file-spaces/catalog"]);
});
it.each(["department", "customer"])(
  "does not fall back to private files at the unsupported %s URL",
  async (scope) => {
    await render(scope);
    expect(container.textContent).toContain("找不到该文档");
    expect(container.textContent).not.toMatch(/私人文件内容|受限部门|受限客户/);
    expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "/w/space/all",
      "/w/workbench",
    ]);
    expect(request).not.toHaveBeenCalled();
  },
);

it("keeps the tree on member tabs, including the narrow-screen control, without reading file lists", async () => {
  fixture();
  await render("all");
  const tree = () => container.querySelector('[aria-label="空间范围"]');
  const group = () =>
    container.querySelector<HTMLButtonElement>('button[aria-label="我的私人空间 子项"]')!;
  const initial = tree();
  await act(async () => group().click());
  request.mockClear();
  await render("workspaces");
  expect(tree()).toBe(initial);
  expect(group().getAttribute("aria-expanded")).toBe("false");
  expect(tree()?.querySelector('[aria-current="page"]')?.textContent).toBe("空间与成员");
  expect(container.textContent).not.toContain("返回微盘");
  const menu = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
  await act(async () => menu.click());
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  expect(request.mock.calls.some(([url]) => url.endsWith("/list"))).toBe(false);
  data = { ...data, uid: "other" };
  await render("workspaces");
  expect(tree()).not.toBe(initial);
  expect(container.textContent?.replaceAll("我的私人空间", "")).not.toContain("私人空间");
  expect(container.textContent).toContain("微盘目录读取失败");
});
it.each([
  ["company", "暂无可访问的企业微盘"],
  ["project", "申请项目空间"],
  ["all", "暂无文件"],
])("centers the %s state and provides a real destination", async (scope, title) => {
  fixture();
  await render(scope!);
  const card = container.querySelector("main section[role=status]");
  expect(card?.classList.contains("max-w-xl")).toBe(true);
  expect(card?.textContent).toContain(title);
  if (scope === "project")
    expect(card?.querySelector("a")?.getAttribute("href")).toBe(
      "/w/space/workspaces?section=project",
    );
});
it("keeps project access and request errors distinct", async () => {
  fixture();
  data.spaces.push({ id: "p", kind: "project", name: "项目甲" });
  await render("project");
  expect(container.querySelector("main")?.textContent).toContain("核实项目成员身份");
  expect(container.querySelector("main")?.textContent).not.toContain("申请项目空间");
  request.mockRejectedValue(new TypeError("network"));
  await render("all");
  expect(container.querySelector("main section[role=status]")?.textContent).toContain("重新加载");
});
