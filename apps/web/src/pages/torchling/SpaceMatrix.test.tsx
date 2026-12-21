// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Directory } from "../../shell-v3/directory";
import { phaseZero } from "../../shell-v3/runtime";
import { SpaceMatrix } from "../../shell-v3/SpaceMatrix";

let data: Directory;
vi.mock("../../lib/query/rpc", () => ({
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
  vi.stubGlobal("fetch", request);
  request.mockReset();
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
function fixture(permission = "access") {
  request.mockImplementation(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const data = url.endsWith("/catalog")
      ? {
          uid: "u",
          org: "fixture",
          createCompany: false,
          spaces: [
            { kind: "private", name: "私人空间", id: "private", permission, quota: 1024, used: 2 },
          ],
        }
      : url.endsWith("/status")
        ? { configured: false, bound: false, label: "谷歌云盘", bots: [], setup: "请联系管理员" }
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
  expect(request.mock.calls.map((c) => c[0])).not.toContainEqual(
    expect.stringMatching(/company-bots/),
  );
  expect(container.textContent).toContain("私人空间");
  expect(container.querySelectorAll("button[aria-expanded]").length).toBeGreaterThan(3);
  expect(container.textContent).not.toMatch(/新建|上传|空间权限/);
  expect(container.querySelector('input[type="file"]')).toBeNull();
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
it("shows the server setup hint without exposing credentials", async () => {
  fixture();
  await render("drive");
  expect(container.textContent).toContain("请联系管理员");
  expect(container.textContent).not.toContain("CLIENT_SECRET");
});
it.each(["department", "customer"])(
  "does not fall back to private files at the unsupported %s URL",
  async (scope) => {
    await render(scope);
    expect(container.textContent).toContain("暂不可用");
    expect(container.textContent).not.toMatch(/私人文件内容|受限部门|受限客户/);
    expect([...container.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual([
      "/w/space/all",
    ]);
    expect(request).not.toHaveBeenCalled();
  },
);
