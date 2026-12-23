// @vitest-environment jsdom
import { deferred } from "@rakazo/core/test-async";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { ApplyTemplate } from "./ApplyTemplate";
import type { Template } from "./studio";
import { publishedLibrary } from "./studio";
import { TemplateLibraryShell } from "./TemplateLibraryShell";

vi.mock("./LibraryHistory", () => ({
  StandardManager: () => null,
  SpecIndex: () => null,
  DesignHistory: () => null,
}));
let writes = true;
let admin = true;
vi.mock("../../../lib/auth/auth", () => ({ authClient: { useSession: () => ({ data: null }) } }));
vi.mock("./studio", async (original) => ({
  ...(await original<typeof import("./studio")>()),
  useStudio: () => ({ home: "home", uid: "owner", admin }),
  useLibrary: () => ({
    data: {
      editable: true,
      writes,
      platform: ["norms", "bot-templates", "role-templates", "ai-org-templates"].map((family) => ({
        ...item,
        family,
        kind: "platform",
        id: family === "norms" ? "public" : family,
      })),
      items: [item],
    },
  }),
  useRoster: () => ({}),
  useLegacyCatalog: () => ({}),
}));

const norm = publishedLibrary.families.norms[0]!;
const item = {
  kind: "enterprise",
  family: "norms",
  id: "00000000-0000-4000-8000-000000000001",
  revision: 1,
  digest: "a".repeat(64),
  edition: publishedLibrary.edition,
  design: { name: norm.title, body: norm.content, notes: norm.scope, base: norm.id, members: [] },
  payload: norm,
  reviewRuleMatched: true,
};
const notice = "发布后，下一轮对话将使用本规范。自动审查尚未匹配专用规则。";
const request = vi.fn<typeof fetch>();
const response = (matched: boolean) => Response.json({ preview: { reviewRuleMatched: matched } });
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(async () => {
  admin = true;
  writes = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(Error("意外请求")));
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter>
        <TemplateLibraryShell family="norms" />
      </MemoryRouter>,
    ),
  );
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        'section[aria-label="本企业自有设计"] [aria-label^="预览 "]',
      )!
      .click(),
  );
  await act(async () => document.querySelector("summary")!.click());
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});
async function edit(content: string, label = "规范正文") {
  const field = document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      field,
      content,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
it.each(["owner", "admin", "member"])(
  "TLP1-11 %s has consistent actions across three template families",
  async (role) => {
    admin = role !== "member";
    for (const family of ["bot-templates", "role-templates", "ai-org-templates"] as const) {
      await act(async () =>
        root.render(
          <MemoryRouter key={family}>
            <TemplateLibraryShell family={family} />
          </MemoryRouter>,
        ),
      );
      expect(host.textContent?.includes("只读浏览")).toBe(!admin);
      expect(host.textContent?.includes("新建自有模板")).toBe(admin);
      const buttons = host.querySelectorAll('section[aria-label="平台公共模板库"] button');
      expect(buttons).toHaveLength(admin ? 3 : 1);
      expect(buttons[0]?.getAttribute("aria-label")).toMatch(/^预览 /);
    }
  },
);

it("规范命中时无提示，连续编辑后只读预览一次，失配显条，还原原文立即消失", async () => {
  request.mockResolvedValueOnce(response(false));
  expect(document.body.textContent).not.toContain(notice);
  await edit("编辑范围", "适用范围");
  await advance(400);
  await edit("未完成");
  await advance(200);
  await edit("修改后的正文");
  await advance(349);
  expect(request).not.toHaveBeenCalled();
  await advance(1);
  await advance(1);
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0]!;
  expect(url).toBe("/api/v1/torchling/org/studio");
  expect(JSON.parse(String(init?.body))).toMatchObject({
    action: "previewV2",
    ref: { kind: "enterprise", id: item.id, digest: item.digest },
    target: { type: "copy", edits: { scope: "编辑范围", content: "修改后的正文" } },
  });
  expect(document.body.textContent).toContain(notice);
  await edit("新范围", "适用范围");
  await advance(200);
  await edit(norm.content);
  expect(document.body.textContent).not.toContain(notice);
  await advance(400);
  expect(request).toHaveBeenCalledTimes(1);
});
it("新正文命中后，旧预览即使迟到也不能重新显示失配提示", async () => {
  const old = deferred<Response>();
  request.mockReturnValueOnce(old.promise).mockResolvedValueOnce(response(true));
  await edit("旧稿");
  await advance(350);
  const signal = request.mock.calls[0]![1]?.signal;
  await edit(publishedLibrary.families.norms[1]!.content);
  expect(signal?.aborted).toBe(true);
  await advance(350);
  await advance(1);
  expect(request).toHaveBeenCalledTimes(2);
  old.resolve(response(false));
  await advance(1);
  expect(document.body.textContent).not.toContain(notice);
});

async function click(label: string, container: ParentNode = document) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  );
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
it("saves a blank enterprise norm without a platform source or a publish command", async () => {
  await click("取消", document.querySelector("footer")!);
  await click("新建自有模板", host);
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("新建企业规范");
  expect(dialog.textContent).not.toContain(norm.title);
  expect(dialog.textContent).not.toContain("引用到本企业");
  expect(dialog.querySelector("footer")?.textContent).toContain("保存为企业草案");
  for (const [id, value] of [
    ["design-name", "归档规范"],
    ["design-body", "保留发布记录"],
    ["design-notes", "交付组"],
  ] as const) {
    const field = dialog.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`)!;
    expect(field.value).toBe("");
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(
        field,
        value,
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  request.mockResolvedValueOnce(Response.json({ revision: 1 }));
  await click("保存为企业草案", dialog);
  await advance(1);
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toEqual({
    action: "save",
    revision: 0,
    family: "norms",
    design: {
      name: "归档规范",
      body: "保留发布记录",
      notes: "交付组",
      members: [],
      base: "custom",
    },
  });
});
it("keeps public preview, copy and cancel in their own dialog footer", async () => {
  await click("取消", document.querySelector("footer")!);
  await click("预览并引用", host);
  const dialog = document.querySelector('[role="dialog"]')!;
  await act(async () => dialog.querySelector("summary")!.click());
  expect(dialog.textContent).toContain(norm.title);
  expect(dialog.querySelector("footer")?.textContent).toContain("引用到本企业");
  expect(dialog.querySelector("footer")?.textContent).toContain("取消");
  expect(dialog.querySelector("[data-modal-body]")?.textContent).not.toContain("引用到本企业");
  expect(request).not.toHaveBeenCalled();
});

it.each(["platform", "enterprise"] as const)(
  "publishes %s norms independently of template writes",
  async (kind) => {
    writes = false;
    request.mockResolvedValueOnce(Response.json({ publication: null }));
    await act(async () =>
      root.render(
        <MemoryRouter key="publish">
          <ApplyTemplate item={{ ...item, kind } as Template} onClose={vi.fn()} />
        </MemoryRouter>,
      ),
    );
    await advance(20);
    const confirm = [...document.querySelectorAll("button")].find(
      (b) => b.textContent === "确认发布",
    )!;
    expect(confirm.disabled).toBe(true);
    const field = document.querySelector<HTMLInputElement>('[aria-label="发布版本号"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
        field,
        "v1.34",
      );
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(confirm.disabled).toBe(false);
  },
);
