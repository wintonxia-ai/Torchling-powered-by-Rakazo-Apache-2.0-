// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { ApplyTemplate } from "./ApplyTemplate";
import type { Template } from "./studio";
import { publishedLibrary } from "./studio";
import { TemplateLibraryShell } from "./TemplateLibraryShell";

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
  useRoster: () => ({
    data: { bots: [{ id: "main-bot", main: true, kind: "private" }], teams: [] },
  }),
  useLegacyCatalog: () => ({}),
}));

const norm = publishedLibrary.families.norms[0]!;
const item = {
  kind: "enterprise" as const,
  family: "norms" as const,
  id: "00000000-0000-4000-8000-000000000001",
  revision: 1,
  digest: "a".repeat(64),
  edition: publishedLibrary.edition,
  design: {
    name: norm.title,
    body: norm.content,
    notes: "",
    base: norm.id,
    members: [],
  },
  payload: norm,
  reviewRuleMatched: true,
};
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  admin = true;
  writes = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request.mockReset().mockRejectedValue(Error("意外请求")));
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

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

it("replaces the norms template library with the current enterprise standard", async () => {
  request.mockResolvedValue(
    Response.json({
      publication: {
        title: "企业通用安全与协作底线规范（默认 v1.0）",
        scope: "全企业",
        content: "现行正文",
        revision: 1,
        version: "v1.0",
        publishedAt: "2026-12-01T00:00:00.000Z",
        enabled: true,
        publisher: "管理员",
      },
      history: [],
    }),
  );
  await act(async () =>
    root.render(
      <MemoryRouter>
        <TemplateLibraryShell family="norms" />
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("现行正文"));
  expect(host.textContent).not.toContain("平台公共模板库");
  expect(host.textContent).not.toContain("新建自有模板");
  expect(host.querySelector('input[aria-label="搜索模板"]')).toBeNull();
});

it.each(["platform", "enterprise"] as const)(
  "publishes %s norms independently of template writes",
  async (kind) => {
    writes = false;
    request.mockResolvedValue(
      Response.json({
        publication: { version: "v1.6", revision: 6, enabled: true },
        history: [{ version: "v1.5", revision: 5, title: "旧版" }],
      }),
    );
    await act(async () =>
      root.render(
        <MemoryRouter key="publish">
          <ApplyTemplate item={{ ...item, kind, family: "norms" } as Template} onClose={vi.fn()} />
        </MemoryRouter>,
      ),
    );
    await vi.waitFor(() => {
      const field = document.querySelector<HTMLInputElement>('[aria-label="发布版本号"]');
      expect(field?.value).toBe("v1.7");
    });
    const confirm = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "确认发布",
    )!;
    expect(confirm.disabled).toBe(false);
    expect(document.body.textContent).toContain("全企业私人和公共 Bot");
  },
);
