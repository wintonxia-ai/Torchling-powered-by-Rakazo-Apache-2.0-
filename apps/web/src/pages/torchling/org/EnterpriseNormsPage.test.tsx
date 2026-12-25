// @vitest-environment jsdom
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../../lib/query/query-root.test-support";
import { EnterpriseNormsPage } from "./EnterpriseNormsPage";

let admin = true;
vi.mock("./studio", async (original) => ({
  ...(await original<typeof import("./studio")>()),
  useStudio: () => ({ home: "home", uid: "owner", admin }),
  useRoster: () => ({
    data: { bots: [{ id: "main-bot", main: true, kind: "private" }], teams: [] },
  }),
}));

const publication = {
  title: "企业通用安全与协作底线规范（默认 v1.0）",
  scope: "全企业私人和公共 Bot",
  content: "现行正文",
  revision: 2,
  version: "v1.6",
  publishedAt: "2026-12-01T00:00:00.000Z",
  enabled: true,
  publisher: "管理员甲",
  tuning: { batchThreshold: 5, largeMiB: 10, overlays: [] as const },
};
const historicalTuning = { batchThreshold: 20, largeMiB: 50, overlays: ["privacy"] as const };
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;

beforeEach(() => {
  admin = true;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async (input, init) => {
      if (init?.method === "POST")
        return Response.json({
          publication: { ...publication, revision: 3, version: "v1.7", content: "已回滚" },
        });
      if (String(input).includes("revision=1"))
        return Response.json({
          publication: {
            ...publication,
            revision: 1,
            version: "v1.5",
            content: "旧正文",
            tuning: historicalTuning,
          },
        });
      return Response.json({
        publication,
        history: [{ revision: 1, title: publication.title, version: "v1.5" }],
      });
    }),
  );
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  root.queryClient.clear();
  host.remove();
  vi.unstubAllGlobals();
});

async function renderPage() {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={["/w/org/norms"]}>
        <Routes>
          <Route path="/w/org/norms" element={<EnterpriseNormsPage />} />
          <Route path="/w/workbench/:botId" element={<p>主 Bot 工作台</p>} />
        </Routes>
      </MemoryRouter>,
    ),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("现行正文"));
}

it("shows a single current card and hides the public template library", async () => {
  await renderPage();
  expect(host.textContent).toContain("企业通用安全与协作底线规范");
  expect(host.textContent).not.toContain("（默认 v1.0）");
  expect(host.textContent).toContain("v1.6");
  expect(host.textContent).toContain("管理员甲");
  expect(host.textContent).toContain("用 AI 调整企业规范");
  expect(host.textContent).toContain("手动微调 / 快速定制");
  expect(host.textContent).not.toContain("新建自有模板");
  expect(host.textContent).not.toContain("平台公共模板库");
  expect(host.querySelector("details")?.open).toBe(false);
});

it("keeps the norms page read-only for members", async () => {
  admin = false;
  await renderPage();
  expect(host.textContent).toContain("只读浏览");
  expect(host.textContent).not.toContain("用 AI 调整企业规范");
  expect(host.textContent).not.toContain("恢复出厂默认");
});

it("prefills the main bot workbench when adjusting norms with AI", async () => {
  await renderPage();
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "用 AI 调整企业规范")!
      .click(),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("主 Bot 工作台"));
});

it("keeps historical tuning when rolling back to a previous revision", async () => {
  await renderPage();
  await act(async () => host.querySelector("details")!.setAttribute("open", ""));
  host.querySelector("details")!.open = true;
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent?.includes("v1.5"))!
      .click(),
  );
  await vi.waitFor(() => expect(host.textContent).toContain("旧正文"));
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "回滚到此版本")!
      .click(),
  );
  await vi.waitFor(() =>
    expect(request.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
  );
  const posted = request.mock.calls.find(([, init]) => init?.method === "POST");
  expect(JSON.parse(String(posted?.[1]?.body))).toMatchObject({
    content: "旧正文",
    tuning: historicalTuning,
    baseRevision: 2,
  });
});

it("restores factory defaults without carrying the current custom tuning", async () => {
  await renderPage();
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "恢复出厂默认")!
      .click(),
  );
  await act(async () =>
    [...document.querySelectorAll("button")]
      .find((button) => button.textContent === "确认恢复")!
      .click(),
  );
  await vi.waitFor(() =>
    expect(request.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
  );
  const posted = request.mock.calls.find(([, init]) => init?.method === "POST");
  const body = JSON.parse(String(posted?.[1]?.body)) as { tuning?: unknown; content: string };
  expect(body.tuning).toBeUndefined();
  expect(body.content).toContain("信息保密与隐私隔离");
});
