// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { BotSkillControlPanel } from "./BotSkillControlPanel";

vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../lib/query/query", () => ({
  useQueryUserId: () => "owner",
}));

const hash = `04fde1472961${"a".repeat(52)}`;
const official = {
  skill: "ent-official-notes",
  name: "会议纪要增强",
  version: hash,
  sourceKind: "official" as const,
};
const request = vi.fn<typeof fetch>();
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let catalog: (typeof official)[] = [official];
let reason = "云端";

beforeEach(() => {
  catalog = [official];
  reason = "云端";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async () =>
      Response.json({
        items: [
          {
            skill: official.skill,
            name: official.name,
            version: official.version,
            sourceKind: official.sourceKind,
            role: "单 Bot 技能",
            kind: "direct",
            state: "enabled",
            active: true,
            canToggle: true,
          },
        ],
        catalog,
        revision: 1,
        affectedTasks: 0,
        projection: {
          active: [{ skill: official.skill, name: official.name, version: official.version }],
          suspended: [],
          governance: [],
          limit: 5,
          reason,
        },
      }),
    ),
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

async function renderPanel() {
  await act(async () => root.render(<BotSkillControlPanel space="home" botId="bot-1" />));
  await vi.waitFor(() => expect(host.textContent).toContain("添加技能"));
}

it("uses plain add-skill copy and keeps the 12-char digest out of visible text", async () => {
  await renderPanel();
  expect(host.textContent).toContain(
    "岗位默认技能自动配备，另可按需手动添加单 Bot 技能，最多同时生效 5 项",
  );
  expect(host.textContent).toContain("企业官方");
  expect(host.textContent).not.toContain("挂载技能");
  expect(host.textContent).not.toContain("04fde1472961");
  expect(host.querySelector(`[title="${hash}"]`)).toBeTruthy();
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "添加技能")!
      .click(),
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("为当前助手添加技能"));
  expect(document.body.textContent).toContain("确认添加");
  expect(document.body.textContent).not.toContain("挂载到当前 Bot");
  expect(document.body.textContent).not.toContain("确认挂载");
  expect(document.body.textContent).not.toContain("04fde1472961");
});

it("explains an empty catalog instead of silently disabling add", async () => {
  catalog = [];
  await renderPanel();
  const add = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "添加技能",
  );
  expect(add?.disabled).toBe(true);
  expect(host.textContent).toContain("当前暂无可添加的新技能");
});

it("asks public service bots to enable official skills first", async () => {
  catalog = [];
  reason = "公共服务";
  await renderPanel();
  expect(host.textContent).toContain("暂无可添加的企业官方技能，请先在技能中心启用");
  expect(host.textContent).not.toContain("当前暂无可添加的新技能");
});

it("lists compliant built-in skills in the add picker while filtering privileged built-ins", async () => {
  catalog = [
    {
      skill: "builtin:torchling:expert-panel-debate",
      name: "专家开会 · 多视角论证会",
      version: hash,
      sourceKind: "official",
    },
    {
      skill: "builtin:evolution:diagnose-propose",
      name: "进化官 · 归因与改进提案",
      version: hash,
      sourceKind: "official",
    },
    {
      skill: "builtin:harness:engineering-gate",
      name: "工程执行门禁",
      version: hash,
      sourceKind: "official",
    },
    {
      skill: "platform:gov:router",
      name: "治理导航",
      version: hash,
      sourceKind: "official",
    },
  ];
  await renderPanel();
  await act(async () =>
    [...host.querySelectorAll("button")]
      .find((button) => button.textContent === "添加技能")!
      .click(),
  );
  await vi.waitFor(() => expect(document.body.textContent).toContain("为当前助手添加技能"));
  expect(document.body.textContent).toContain("专家开会 · 多视角论证会 · 官方内置");
  expect(document.body.textContent).not.toContain("进化官 · 归因与改进提案");
  expect(document.body.textContent).not.toContain("工程执行门禁");
  expect(document.body.textContent).not.toContain("治理导航");
});

it("shows a friendly plain-text Chinese message instead of Unexpected token on HTML 403/502 responses", async () => {
  // 1. GET returns WAF HTML 403
  request.mockResolvedValueOnce(
    new Response("<html><body><h1>403 Forbidden</h1><script>alert(1)</script></body></html>", {
      status: 403,
      headers: { "content-type": "text/html" },
    }),
  );
  await act(async () => root.render(<BotSkillControlPanel space="home" botId="bot-1" />));
  await vi.waitFor(() =>
    expect(host.textContent).toContain("服务暂时拒绝了该请求（HTTP 403），请稍后重试或联系管理员"),
  );
  expect(host.textContent).not.toContain("Unexpected token");
  expect(host.querySelector("script")).toBeNull();

  // 2. Normal GET, then POST mutation returns gateway HTML 502
  await act(async () => root.unmount());
  root.queryClient.clear();
  root = createQueryRoot(host);
  request.mockResolvedValueOnce(
    Response.json({
      items: [
        {
          skill: official.skill,
          name: official.name,
          version: official.version,
          sourceKind: official.sourceKind,
          role: "单 Bot 技能",
          kind: "direct",
          state: "enabled",
          active: true,
          canToggle: true,
        },
      ],
      catalog: [official],
      revision: 1,
      affectedTasks: 0,
      projection: {
        active: [{ skill: official.skill, name: official.name, version: official.version }],
        suspended: [],
        governance: [],
        limit: 5,
        reason: "云端",
      },
    }),
  );
  request.mockResolvedValueOnce(
    new Response("<html><head><title>502 Bad Gateway</title></head></html>", {
      status: 502,
      headers: { "content-type": "text/html" },
    }),
  );
  // refetch after onError
  request.mockResolvedValueOnce(
    Response.json({
      items: [
        {
          skill: official.skill,
          name: official.name,
          version: official.version,
          sourceKind: official.sourceKind,
          role: "单 Bot 技能",
          kind: "direct",
          state: "enabled",
          active: true,
          canToggle: true,
        },
      ],
      catalog: [official],
      revision: 1,
      affectedTasks: 0,
      projection: {
        active: [{ skill: official.skill, name: official.name, version: official.version }],
        suspended: [],
        governance: [],
        limit: 5,
        reason: "云端",
      },
    }),
  );
  await renderPanel();
  const pauseBtn = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === "停用",
  )!;
  await act(async () => pauseBtn.click());
  await vi.waitFor(() =>
    expect(host.textContent).toContain("服务暂时不可用（HTTP 502），请稍后重试"),
  );
  expect(host.textContent).not.toContain("Unexpected token");
  expect(host.textContent).not.toContain("<html>");
});
