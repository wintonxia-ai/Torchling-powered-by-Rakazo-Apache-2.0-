// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResumableUploadBar } from "../../components/doc-host/ResumableUploadBar";
import { workspaceRoute } from "../registry";
import { SpaceMatrix } from "../SpaceMatrix";
import { FilePane } from "./FilePane";

const workspace = {
  data: {
    uid: "u",
    admin: false,
    people: [],
    bots: [],
    publicBots: [],
    spaces: [{ id: "home", name: "私人空间", kind: "private" }],
  },
  activeSpaceId: "home",
  activity: {},
  route: "space/all",
};

vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  withSpaceHeaders: (init: HeadersInit) => new Headers(init),
}));
vi.mock("../Embedded", () => ({
  Embedded: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../workspace-context", () => ({
  useWorkspace: () => workspace,
}));
vi.mock("../../pages/auth/CompanyWorkspacesPage", () => ({ CompanyWorkspacesPage: () => null }));
vi.mock("../../pages/shell/chat/BotSharedFiles", () => ({ BotSharedFiles: () => null }));
vi.mock("../../pages/space/Artifacts", () => ({ ArtifactsPage: () => <div>私人文件内容</div> }));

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
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const space = {
  id: "677e5ea9-9302-4177-9dc8-35675ba1c47c",
  native: "b553fb46-1ee1-4af7-9e8f-c16dd6855254",
  name: "项目空间",
  kind: "project",
  permission: "manage" as const,
  authority: false,
  owner_access: false,
  quota: 1024,
  used: 0,
};

const catalog = {
  uid: "u",
  org: "fixture",
  createCompany: false,
  spaces: [
    {
      kind: "private",
      name: "私人空间",
      id: "private",
      permission: "manage",
      quota: 1024,
      used: 2,
    },
  ],
};

it("offers a clear-search action when the disk search returns no files", async () => {
  const clearSearch = vi.fn();
  await act(async () =>
    root.render(
      <FilePane
        searching
        space={space}
        page={{ rows: [], folders: [] }}
        view=""
        parent={null}
        request={vi.fn()}
        open={vi.fn()}
        refresh={vi.fn()}
        denied={vi.fn()}
        clearSearch={clearSearch}
      />,
    ),
  );
  const button = [...container.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("清空搜索，恢复全部文件"),
  );
  expect(button).toBeTruthy();
  await act(async () => button!.click());
  expect(clearSearch).toHaveBeenCalledOnce();
});

it("shows a missing-document page for an unknown drive deep link instead of spinning", async () => {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/drive/missing"]}>
        <SpaceMatrix scope="drive" />
      </MemoryRouter>,
    ),
  );
  expect(container.textContent).toContain("找不到该文档，可能已被删除或您暂无访问权限");
  expect(container.textContent).toContain("返回微盘");
  expect(container.textContent).toContain("返回工作台");
  expect(container.textContent).not.toContain("正在打开空间");
  expect(request).not.toHaveBeenCalled();
});

it("routes /w/docs/nonexistent-qa-948 to the missing-document fallback with both return links", async () => {
  const resolved = workspaceRoute("/w/docs/nonexistent-qa-948", new URLSearchParams());
  expect(resolved).toBe("space/docs");
  const [, scope] = resolved.split("/");
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/docs/nonexistent-qa-948"]}>
        <SpaceMatrix scope={scope ?? "all"} />
      </MemoryRouter>,
    ),
  );
  expect(container.textContent).toContain("找不到该文档，可能已被删除或您暂无访问权限");
  expect(container.querySelector('a[href="/w/space/all"]')?.textContent).toBe("返回微盘");
  expect(container.querySelector('a[href="/w/workbench"]')?.textContent).toBe("返回工作台");
  expect(container.textContent).not.toContain("正在打开空间");
  expect(request).not.toHaveBeenCalled();
});

it("shows a missing-document page when a disk deep link cannot be resolved", async () => {
  request.mockImplementation(async (url: string) => {
    if (String(url).endsWith("/catalog")) return { ok: true, json: async () => catalog };
    throw Error("list should not run for a missing disk");
  });
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/space/all?disk=deleted-disk"]}>
        <SpaceMatrix scope="all" />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(() =>
    expect(container.textContent).toContain("找不到该文档，可能已被删除或您暂无访问权限"),
  );
  expect(container.textContent).toContain("返回微盘");
  expect(container.textContent).toContain("返回工作台");
  expect(container.textContent).not.toContain("正在打开空间");
});

it("closes the mobile disk drawer from the overlay and after history changes", async () => {
  request.mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => (String(url).endsWith("/catalog") ? catalog : { rows: [], folders: [] }),
  }));
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/space/all"]}>
        <SpaceMatrix scope="all" />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(() =>
    expect(
      [...container.querySelectorAll("button")].some((node) =>
        node.textContent?.includes("切换空间"),
      ),
    ).toBe(true),
  );
  const toggle = [...container.querySelectorAll("button")].find((node) =>
    node.textContent?.includes("切换空间"),
  )!;
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const overlay = container.querySelector<HTMLButtonElement>('button[aria-label="收起空间列表"]');
  expect(overlay).toBeTruthy();
  await act(async () => overlay!.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle.click());
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  await act(async () => window.dispatchEvent(new PopStateEvent("popstate")));
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
});

it("rejects html uploads in the picker and still accepts svg preview files", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  await act(async () =>
    root.render(
      <ResumableUploadBar
        label="微盘"
        target={{ ownerKind: "private_disk", ownerObjectId: space.id }}
        onUploaded={vi.fn()}
      />,
    ),
  );
  const input = container.querySelector("input")!;
  const html = new File(["<html></html>"], "page.html", { type: "text/html" });
  Object.defineProperty(input, "files", { configurable: true, value: [html] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(container.textContent).toContain("不支持上传网页或可执行脚本文件");
  expect(fetchMock).not.toHaveBeenCalled();

  const svg = new File(["<svg xmlns='http://www.w3.org/2000/svg'></svg>"], "一次图.svg", {
    type: "image/svg+xml",
  });
  Object.defineProperty(input, "files", { configurable: true, value: [svg] });
  await act(async () => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(container.textContent).toContain("一次图.svg");
});
