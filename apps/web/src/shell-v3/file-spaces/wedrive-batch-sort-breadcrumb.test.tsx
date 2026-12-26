// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SpaceMatrix } from "../SpaceMatrix";
import type { RequestFiles } from "./client";
import { FilePane } from "./FilePane";

vi.mock("../../components/doc-host/ResumableUploadBar", () => {
  const React = require("react") as typeof import("react");
  return {
    FileButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
    useResumablePicker: () => null,
    ResumableUploadBar: ({ children }: { children: React.ReactNode }) => children,
  };
});
vi.mock("../../components/doc-host/DocumentReferencesDrawer", () => ({
  DocumentHostModal: () => null,
  DocumentReferencesDrawer: () => null,
}));
vi.mock("../../lib/query/rpc", async (original) => ({
  ...(await original<typeof import("../../lib/query/rpc")>()),
  withSpaceHeaders: (init: HeadersInit) => new Headers(init),
}));
vi.mock("../Embedded", () => ({
  Embedded: ({ children }: { children: React.ReactNode }) => children,
}));
const stableWorkspace = {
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
vi.mock("../workspace-context", () => ({
  useWorkspace: () => stableWorkspace,
}));
vi.mock("../../pages/auth/CompanyWorkspacesPage", () => ({ CompanyWorkspacesPage: () => null }));
vi.mock("../../pages/shell/chat/BotSharedFiles", () => ({ BotSharedFiles: () => null }));
vi.mock("../../pages/space/Artifacts", () => ({ ArtifactsPage: () => <div>私人文件内容</div> }));

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

const space = {
  id: "677e5ea9-9302-4177-9dc8-35675ba1c47c",
  native: "b553fb46-1ee1-4af7-9e8f-c16dd6855254",
  name: "500kW项目空间",
  kind: "project",
  permission: "manage" as const,
  authority: false,
  owner_access: false,
  quota: 1024 * 1024,
  used: 0,
};

const sampleRows = [
  {
    id: "f-b",
    name: "B-方案.pdf",
    parent: null,
    folder: false,
    size: 500,
    media: "application/pdf",
    modified: "2026-12-20T10:00:00Z",
  },
  {
    id: "f-a",
    name: "A-纪要.md",
    parent: null,
    folder: false,
    size: 2048,
    media: "text/markdown",
    modified: "2026-12-25T10:00:00Z",
  },
  {
    id: "f-c",
    name: "C-明细.xlsx",
    parent: null,
    folder: false,
    size: 120,
    media: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    modified: "2026-12-22T10:00:00Z",
  },
];

function setMedia(matches: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setMedia(false);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("supports multi-select batch delete with confirmation modal and RBAC per-item failure summary", async () => {
  const request = vi.fn(async (_op: string, body?: object) => {
    const id = (body as { id?: string } | undefined)?.id;
    if (id === "f-b") {
      throw new Error("WRITE_DOWNGRADED_READONLY");
    }
    return { ok: true };
  });
  const refresh = vi.fn();

  await act(async () =>
    root.render(
      <FilePane
        space={space}
        page={{ rows: sampleRows, folders: [] }}
        view=""
        parent={null}
        request={request as unknown as RequestFiles}
        open={vi.fn()}
        refresh={refresh}
        denied={vi.fn()}
      />,
    ),
  );

  const selectA = container.querySelector<HTMLInputElement>(
    'input[type="checkbox"][aria-label*="A-纪要.md"]',
  )!;
  const selectB = container.querySelector<HTMLInputElement>(
    'input[type="checkbox"][aria-label*="B-方案.pdf"]',
  )!;
  expect(selectA).toBeTruthy();
  expect(selectB).toBeTruthy();

  await act(async () => {
    selectA.click();
    selectB.click();
  });

  expect(container.textContent).toContain("已选 2 项");
  const batchDeleteBtn = [...container.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("批量删除"),
  )!;
  expect(batchDeleteBtn).toBeTruthy();

  await act(async () => {
    batchDeleteBtn.click();
  });

  // Secondary confirmation dialog appears before any trash request fires
  expect(request).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("确认将选中的 2 项移入回收站");

  const confirmBtn = [...document.querySelectorAll("button")].find((b) =>
    b.textContent?.includes("确认移入回收站"),
  )!;
  expect(confirmBtn).toBeTruthy();

  await act(async () => {
    confirmBtn.click();
  });

  await vi.waitFor(() => {
    expect(request).toHaveBeenCalledTimes(2);
  });
  expect(request).toHaveBeenCalledWith("trash", expect.objectContaining({ id: "f-a" }));
  expect(request).toHaveBeenCalledWith("trash", expect.objectContaining({ id: "f-b" }));
  expect(refresh).toHaveBeenCalled();
  // Friendly per-item fault-tolerant summary with RBAC reason
  expect(container.textContent).toContain("已移入回收站 1 项");
  expect(container.textContent).toContain("1 项失败");
  expect(container.textContent).toContain("B-方案.pdf");
  expect(container.textContent).toContain("当前只有查看权限");
});

it("sorts files by name, modified time, and file size in both ascending and descending order", async () => {
  await act(async () =>
    root.render(
      <FilePane
        space={space}
        page={{ rows: sampleRows, folders: [] }}
        view=""
        parent={null}
        request={vi.fn()}
        open={vi.fn()}
        refresh={vi.fn()}
        denied={vi.fn()}
      />,
    ),
  );

  const visibleOrder = () =>
    [...container.querySelectorAll("[data-file-pane-list] article [title]")].map((el) =>
      el.getAttribute("title"),
    );

  const sortSelect = container.querySelector<HTMLSelectElement>('select[aria-label="排序方式"]')!;
  const dirButton = container.querySelector<HTMLButtonElement>(
    'button[data-testid="file-sort-dir"]',
  )!;
  expect(sortSelect).toBeTruthy();
  expect(dirButton).toBeTruthy();

  // Name asc
  await act(async () => {
    sortSelect.value = "name";
    sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(visibleOrder()).toEqual(["A-纪要.md", "B-方案.pdf", "C-明细.xlsx"]);

  // Name desc
  await act(async () => {
    dirButton.click();
  });
  expect(visibleOrder()).toEqual(["C-明细.xlsx", "B-方案.pdf", "A-纪要.md"]);

  // Size desc -> asc
  await act(async () => {
    sortSelect.value = "size";
    sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(visibleOrder()).toEqual(["A-纪要.md", "B-方案.pdf", "C-明细.xlsx"]);

  await act(async () => {
    dirButton.click();
  });
  expect(visibleOrder()).toEqual(["C-明细.xlsx", "B-方案.pdf", "A-纪要.md"]);

  // Modified asc -> desc
  await act(async () => {
    sortSelect.value = "modified";
    sortSelect.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(visibleOrder()).toEqual(["B-方案.pdf", "C-明细.xlsx", "A-纪要.md"]);

  await act(async () => {
    dirButton.click();
  });
  expect(visibleOrder()).toEqual(["A-纪要.md", "C-明细.xlsx", "B-方案.pdf"]);
});

it("keeps L0, ellipsis toggle, parent (L3), and current (L4) visible and clickable on 390px narrow screen", async () => {
  setMedia(true);
  const scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView;

  const folders = [
    { id: "l1", name: "一级年度归档目录", parent: null, folder: true },
    { id: "l2", name: "二级电力项目资料", parent: "l1", folder: true },
    { id: "l3", name: "三级设计评审文档", parent: "l2", folder: true },
    { id: "l4", name: "四级终稿交付包", parent: "l3", folder: true },
  ];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (String(url).endsWith("/catalog")) {
        return {
          ok: true,
          json: async () => ({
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
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({ rows: [], folders }),
      };
    }),
  );

  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/space/private?disk=private&folder=l4"]}>
        <SpaceMatrix scope="private" />
      </MemoryRouter>,
    ),
  );

  await vi.waitFor(() => {
    expect(container.querySelector('nav[aria-label="文件路径"]')).toBeTruthy();
  });

  const nav = container.querySelector('nav[aria-label="文件路径"]')!;
  // L0 root, collapse trigger, L3 parent, and L4 current are all rendered & clickable
  expect(nav.textContent).toContain("私人空间");
  expect(nav.textContent).toContain("三级设计评审文档");
  expect(nav.textContent).toContain("四级终稿交付包");
  expect(nav.querySelector('[aria-current="page"]')?.textContent).toContain("四级终稿交付包");

  const expandBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label="展开中间目录"]',
  )!;
  expect(expandBtn).toBeTruthy();
  expect(expandBtn.getAttribute("aria-expanded")).toBe("false");

  // Expanding middle ancestors reveals L1 & L2 as clickable links
  await act(async () => {
    expandBtn.click();
  });
  expect(expandBtn.getAttribute("aria-expanded")).toBe("true");
  const expandedText = container.querySelector('[aria-label="中间目录"]')?.textContent ?? "";
  expect(expandedText).toContain("一级年度归档目录");
  expect(expandedText).toContain("二级电力项目资料");
  expect(scrollIntoView).toHaveBeenCalled();

  // Clicking a refresh button keeps FilePane mounted (soft refresh) so active upload queues are never aborted
  const paneBefore = container.querySelector('[data-file-pane-list], main section[role="status"]');
  const refreshBtn = container.querySelector<HTMLButtonElement>('button[aria-label="刷新"]')!;
  await act(async () => {
    refreshBtn.click();
  });
  expect(container.querySelector('nav[aria-label="文件路径"]')).toBe(nav);
  expect(paneBefore).toBeTruthy();
});

it("uses mobile-friendly upload copy and 512 MB unit on narrow screens while preserving desktop drag copy", async () => {
  // Narrow mobile viewport (< 640px)
  setMedia(true);
  await act(async () =>
    root.render(
      <FilePane
        space={space}
        page={{ rows: [], folders: [] }}
        view=""
        parent={null}
        request={vi.fn()}
        open={vi.fn()}
        refresh={vi.fn()}
        denied={vi.fn()}
      />,
    ),
  );
  expect(container.textContent).toContain("选择文件上传");
  expect(container.textContent).toContain("512 MB");
  expect(container.textContent).not.toContain("将文件拖到这里");
  expect(container.textContent).not.toContain("512 MiB");

  // Desktop viewport (>= 640px)
  setMedia(false);
  await act(async () =>
    root.render(
      <FilePane
        space={{ ...space, id: "desktop-space-id" }}
        page={{ rows: [], folders: [] }}
        view=""
        parent={null}
        request={vi.fn()}
        open={vi.fn()}
        refresh={vi.fn()}
        denied={vi.fn()}
      />,
    ),
  );
  expect(container.textContent).toContain("将文件拖到这里");
  expect(container.textContent).toContain("512 MB");
  expect(container.textContent).not.toContain("512 MiB");
});
