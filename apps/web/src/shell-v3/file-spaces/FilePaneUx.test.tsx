// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
const rows = [
  {
    id: "a",
    name: "[QA-E2E-20261225]项目启动会议纪要-最终版.torchdoc",
    parent: null,
    folder: false,
    size: 12,
    media: "text/plain",
    modified: "2026-12-25",
  },
  {
    id: "b",
    name: "[QA-E2E-20261225]项目启动会议纪要-修订对照.pdf",
    parent: null,
    folder: false,
    size: 24,
    media: "application/pdf",
    modified: "2026-12-25",
  },
];

function media(matches: boolean) {
  vi.stubGlobal("matchMedia", () => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  media(false);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("fills the file list, colors format icons, and keeps full names in title", async () => {
  await act(async () =>
    root.render(
      <FilePane
        space={space}
        page={{ rows, folders: [] }}
        view=""
        parent={null}
        request={vi.fn()}
        open={vi.fn()}
        refresh={vi.fn()}
        denied={vi.fn()}
      />,
    ),
  );
  const list = document.querySelector("[data-file-pane-list]");
  expect(list?.className).toContain("w-full");
  expect(list?.className).not.toContain("max-w-3xl");
  expect(document.querySelector('[data-file-kind="torchdoc"]')?.getAttribute("class")).toContain(
    "text-emerald-600",
  );
  expect(document.querySelector('[data-file-kind="pdf"]')?.getAttribute("class")).toContain(
    "text-red-600",
  );
  expect(document.querySelector(`[title="${rows[0]!.name}"]`)?.getAttribute("title")).toBe(
    rows[0]!.name,
  );
});

it("uses middle ellipsis on a 390-wide disk so same-prefix names stay distinct", async () => {
  media(true);
  await act(async () =>
    root.render(
      <FilePane
        space={space}
        page={{ rows, folders: [] }}
        view=""
        parent={null}
        request={vi.fn()}
        open={vi.fn()}
        refresh={vi.fn()}
        denied={vi.fn()}
      />,
    ),
  );
  const names = [...document.querySelectorAll("[title]")].map((node) => node.textContent ?? "");
  const shown = names.filter((name) => name.includes("…"));
  expect(shown).toHaveLength(2);
  expect(shown[0]).toContain(".torchdoc");
  expect(shown[1]).toContain(".pdf");
  expect(shown[0]).not.toBe(shown[1]);
  expect(document.querySelector(`[title="${rows[0]!.name}"]`)).toBeTruthy();
  expect(document.querySelector(`[title="${rows[1]!.name}"]`)).toBeTruthy();
});

function byLabel(label: string) {
  return Array.from(document.querySelectorAll("button")).find(
    (button) => button.textContent === label,
  );
}

async function trashPane(permission: "manage" | "access", folder = false) {
  const request = vi.fn().mockResolvedValue({ ok: true });
  const refresh = vi.fn();
  await act(async () =>
    root.render(
      <FilePane
        space={{ ...space, permission }}
        page={{ rows: [{ ...rows[0]!, folder }], folders: [] }}
        view="trash"
        parent={null}
        request={request}
        open={vi.fn()}
        refresh={refresh}
        denied={vi.fn()}
      />,
    ),
  );
  return { request, refresh };
}

it("purges only after confirmation and refreshes the trash", async () => {
  const { request, refresh } = await trashPane("manage", true);
  expect(byLabel("恢复")).toBeDefined();
  await act(async () => byLabel("彻底删除")!.click());
  expect(document.body.textContent).toContain("文件夹内的所有内容将一并删除。彻底删除后无法恢复");
  expect(request).not.toHaveBeenCalled();
  await act(async () => byLabel("取消")!.click());
  expect(request).not.toHaveBeenCalled();
  await act(async () => byLabel("彻底删除")!.click());
  await act(async () => byLabel("确认彻底删除")!.click());
  expect(request).toHaveBeenCalledExactlyOnceWith(
    "purge",
    expect.objectContaining({ space: space.id, id: "a" }),
  );
  expect(refresh).toHaveBeenCalledOnce();
  expect(document.body.textContent).toContain("已彻底删除");
  expect(byLabel("确认彻底删除")).toBeUndefined();
});

it("keeps the item when purge permission is revoked", async () => {
  const { request, refresh } = await trashPane("manage");
  request.mockRejectedValueOnce(Error("无法访问，请核对权限"));
  await act(async () => byLabel("彻底删除")!.click());
  await act(async () => byLabel("确认彻底删除")!.click());
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("请核对权限");
  expect(refresh).not.toHaveBeenCalled();
});

it("does not expose permanent deletion with read access", async () => {
  await trashPane("access");
  expect(byLabel("彻底删除")).toBeUndefined();
});
