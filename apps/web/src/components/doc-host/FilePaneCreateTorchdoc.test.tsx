// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FilePane } from "../../shell-v3/file-spaces/FilePane";

const addedFiles: File[] = [];
let uploadCallback: ((result: { docId: string }, file: File) => void) | undefined;
let openedModalFile: { docId?: string; name?: string; size?: number } | undefined;

vi.mock("../../components/doc-host/ResumableUploadBar", () => {
  const React = require("react") as typeof import("react");
  const Ctx = React.createContext<{
    enabled: boolean;
    choose: () => void;
    add: (files: File[]) => void;
  } | null>(null);
  return {
    FileButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
    useResumablePicker: () => React.useContext(Ctx),
    ResumableUploadBar: ({
      children,
      enabled,
      onUploaded,
    }: {
      children: React.ReactNode;
      enabled: boolean;
      onUploaded?: (result: { docId: string }, file: File) => void;
    }) => {
      uploadCallback = onUploaded;
      return (
        <Ctx.Provider
          value={{
            enabled,
            choose: () => {},
            add: (files: File[]) => {
              addedFiles.push(...files);
            },
          }}
        >
          {children}
        </Ctx.Provider>
      );
    },
  };
});

vi.mock("../../components/doc-host/DocumentReferencesDrawer", () => ({
  DocumentHostModal: ({
    file,
  }: {
    file: { docId?: string; name?: string; size?: number };
    close: () => void;
  }) => {
    openedModalFile = file;
    return <div data-testid="mock-doc-host-modal">{file.name}</div>;
  },
  DocumentReferencesDrawer: () => null,
}));

vi.mock("@rakazo/ui-web", async (original) => {
  const real = await original<typeof import("@rakazo/ui-web")>();
  return {
    ...real,
    OptionSelect: ({
      "aria-label": ariaLabel,
      value,
      options,
      onValueChange,
    }: {
      "aria-label"?: string;
      value: string;
      options: { value: string; label: string }[];
      onValueChange: (value: string) => void;
    }) => (
      <select aria-label={ariaLabel} value={value} onChange={(e) => onValueChange(e.target.value)}>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    ),
  };
});

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  addedFiles.length = 0;
  uploadCallback = undefined;
  openedModalFile = undefined;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("offers 原生协作文档 (.torchdoc) in micro-disk 新建文档, creates valid TipTap JSON, and auto-opens it", async () => {
  await act(async () =>
    root.render(
      <FilePane
        space={{
          id: "677e5ea9-9302-4177-9dc8-35675ba1c47c",
          native: "b553fb46-1ee1-4af7-9e8f-c16dd6855254",
          name: "500kW项目空间",
          kind: "project",
          permission: "manage",
          authority: false,
          owner_access: false,
          quota: 1024 * 1024,
          used: 0,
        }}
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

  const createBtn = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "新建文档",
  );
  expect(createBtn).toBeTruthy();
  await act(async () => createBtn!.click());

  const select = document.querySelector<HTMLSelectElement>('select[aria-label="文档格式"]');
  expect(select).toBeTruthy();
  const labels = [...select!.options].map((o) => ({ value: o.value, label: o.textContent }));
  expect(labels).toEqual(
    expect.arrayContaining([
      { value: "torchdoc", label: "原生协作文档 (.torchdoc)" },
      { value: "md", label: "Markdown" },
      { value: "txt", label: "纯文本" },
    ]),
  );
  expect(document.body.textContent).toContain("轻量极速多人实时共编");
  expect(document.body.textContent).toContain("适合对外正式文稿和复杂排版");
  expect(document.body.textContent).toContain("适合数字、清单和公式计算");
  expect(document.body.textContent).toContain("适合路演和汇报幻灯片");
  expect(document.body.textContent).toContain("适合写带标题和列表的说明");

  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="名称"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "500kW协同方案");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    select!.value = "torchdoc";
    select!.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const confirmBtn = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "确定",
  );
  expect(confirmBtn).toBeTruthy();
  await act(async () => confirmBtn!.click());

  expect(addedFiles).toHaveLength(1);
  const created = addedFiles[0]!;
  expect(created.name).toBe("500kW协同方案.torchdoc");
  expect(created.type).toBe("text/plain");
  const json = JSON.parse(await created.text());
  expect(json).toEqual({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "500kW协同方案" }],
      },
      { type: "paragraph" },
    ],
  });

  // Completing upload of a .torchdoc file must immediately open DocumentHostModal.
  await act(async () => {
    uploadCallback?.({ docId: "ac6acc87-9b2f-4e87-bc85-93ad415392d9" }, created);
  });
  expect(openedModalFile).toMatchObject({
    docId: "ac6acc87-9b2f-4e87-bc85-93ad415392d9",
    name: "500kW协同方案.torchdoc",
  });
});

it("avoids duplicating the .torchdoc extension when user already typed it", async () => {
  await act(async () =>
    root.render(
      <FilePane
        space={{
          id: "677e5ea9-9302-4177-9dc8-35675ba1c47c",
          native: "b553fb46-1ee1-4af7-9e8f-c16dd6855254",
          name: "500kW项目空间",
          kind: "project",
          permission: "manage",
          authority: false,
          owner_access: false,
          quota: 1024 * 1024,
          used: 0,
        }}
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

  const createBtn = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "新建文档",
  );
  await act(async () => createBtn!.click());

  const select = document.querySelector<HTMLSelectElement>('select[aria-label="文档格式"]')!;
  await act(async () => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="名称"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, "已含后缀.torchdoc");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    select.value = "torchdoc";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });

  const confirmBtn = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "确定",
  );
  await act(async () => confirmBtn!.click());

  expect(addedFiles).toHaveLength(1);
  expect(addedFiles[0]!.name).toBe("已含后缀.torchdoc");
  const json = JSON.parse(await addedFiles[0]!.text());
  expect(json.content[0].content[0].text).toBe("已含后缀");
});

it("shows a Chinese error for oversized or script document names", async () => {
  await act(async () =>
    root.render(
      <FilePane
        space={{
          id: "677e5ea9-9302-4177-9dc8-35675ba1c47c",
          native: "b553fb46-1ee1-4af7-9e8f-c16dd6855254",
          name: "500kW项目空间",
          kind: "project",
          permission: "manage",
          authority: false,
          owner_access: false,
          quota: 1024 * 1024,
          used: 0,
        }}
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
  const createBtn = [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === "新建文档",
  );
  await act(async () => createBtn!.click());
  const input = document.querySelector<HTMLInputElement>('input[aria-label="名称"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, "a".repeat(201));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "确定")!.click(),
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("名称不能超过 200 个字符。");
  expect(addedFiles).toHaveLength(0);
  await act(async () => {
    setter.call(input, "<script>alert(1)</script>");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () =>
    [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "确定")!.click(),
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "名称不能包含脚本标签或尖括号。",
  );
  expect(document.querySelector("script")).toBeNull();
});
