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
  expect(host.textContent).toContain("企业");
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
  expect(host.textContent).toContain("暂无可添加的技能，请先在技能中心启用");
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
  expect(document.querySelector('[aria-label="可用技能"]')?.textContent).toContain(
    "专家开会 · 多视角论证会，官方",
  );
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

it("renders three-state sections, direct resume when slots remain, and swap modal when full", async () => {
  const pausedSkill = {
    skill: "paused-skill-1",
    name: "备选调研技能",
    version: hash,
    sourceKind: "official" as const,
    role: "单 Bot 挂载",
    kind: "direct" as const,
    state: "paused",
    active: false,
    canToggle: true,
    lifecycleState: "paused" as const,
    canEvict: false,
    paramOverrides: { depth: "deep" },
  };
  const overflowSkill = {
    skill: "overflow-skill-1",
    name: "历史超槽技能",
    version: hash,
    sourceKind: "custom" as const,
    role: "单 Bot 挂载",
    kind: "direct" as const,
    state: "enabled",
    active: false,
    canToggle: true,
    lifecycleState: "overflow_suspended" as const,
    canEvict: false,
    reason: "因 5 槽上限暂挂",
  };
  const candidate = {
    skill: "builtin:torchling:expert-panel-debate",
    name: "专家开会 · 多视角论证会",
    version: hash,
    sourceKind: "official" as const,
  };
  const activeDefaults = [
    {
      skill: "builtin:torchling:guide",
      name: "炬灵使用指南",
      version: hash,
      sourceKind: "official" as const,
      role: "岗位默认",
      kind: "role_optional" as const,
      state: "enabled",
      active: true,
      canToggle: true,
      lifecycleState: "active" as const,
      canEvict: true,
    },
    {
      skill: "ent-active-2",
      name: "表格核对技能",
      version: hash,
      sourceKind: "official" as const,
      role: "单 Bot 挂载",
      kind: "direct" as const,
      state: "enabled",
      active: true,
      canToggle: true,
      lifecycleState: "active" as const,
      canEvict: true,
      botParams: { strict: true },
    },
  ];
  const fullPayload = {
    items: [...activeDefaults, pausedSkill, overflowSkill],
    catalog: [candidate],
    revision: 7,
    affectedTasks: 0,
    slotSummary: { used: 5, limit: 5, remaining: 0 },
    projection: {
      active: activeDefaults.map((x) => ({ skill: x.skill, name: x.name, version: x.version })),
      suspended: [
        { skill: overflowSkill.skill, name: overflowSkill.name, reason: overflowSkill.reason },
      ],
      governance: [{ skill: "platform:gov:router", name: "治理导航" }],
      limit: 5,
      reason: "云端",
    },
  };

  const sentBodies: Record<string, unknown>[] = [];
  request.mockReset().mockImplementation(async (_url, init) => {
    if (init?.method === "POST" && typeof init.body === "string") {
      sentBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return Response.json({ revision: 8, state: "enabled" });
    }
    return Response.json(fullPayload);
  });

  await renderPanel();

  // Verify three-state headings + collapsed governance
  expect(host.textContent).toContain("常驻激活槽（5 / 5 槽）");
  expect(host.textContent).toContain("已装 · 按需停用（不占槽）");
  expect(host.textContent).toContain("添加技能候选目录");
  expect(host.textContent).toContain("平台治理 · 只读（1）");
  expect(host.textContent).toContain("已停用 · 不占槽");
  expect(host.textContent).toContain("超槽暂挂");

  // 1. Full slot -> click "启用进槽" on pausedSkill -> opens swap modal -> pick 2nd evictable -> submits atomic swap
  const enableButtons = [...host.querySelectorAll("button")].filter(
    (b) => b.textContent === "启用进槽",
  );
  expect(enableButtons).toHaveLength(2);
  await act(async () => enableButtons[0]!.click());
  await vi.waitFor(() =>
    expect(document.body.textContent).toContain("替换进槽 · 启用 备选调研技能"),
  );

  const secondEvictRadio = document.body.querySelector<HTMLInputElement>(
    'input[name="torch-evict-skill"][value="ent-active-2"]',
  )!;
  expect(secondEvictRadio).toBeTruthy();
  await act(async () => secondEvictRadio.click());

  const confirmSwapBtn = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === "确认替换并启用",
  )!;
  await act(async () => confirmSwapBtn.click());
  await vi.waitFor(() => expect(sentBodies).toHaveLength(1));
  expect(sentBodies[0]).toEqual({
    botId: "bot-1",
    action: "swap",
    expectedRevision: 7,
    evict: { skill: "ent-active-2", version: hash, sourceKind: "official" },
    target: { skill: "paused-skill-1", version: hash, sourceKind: "official", mode: "resume" },
  });

  // 2. Full slot -> click "添加技能" -> two-branch guide -> pick "替换某项进槽" -> submits atomic swap (mode: "mount")
  const addBtn = [...host.querySelectorAll("button")].find((b) => b.textContent === "添加技能")!;
  await act(async () => addBtn.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("替换某项进槽"));
  expect(document.body.textContent).toContain("仅安装并保持停用（不占槽）");

  const confirmMountSwapBtn = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === "替换并启用进槽",
  )!;
  await act(async () => confirmMountSwapBtn.click());
  await vi.waitFor(() => expect(sentBodies).toHaveLength(2));
  expect(sentBodies[1]).toMatchObject({
    botId: "bot-1",
    action: "swap",
    expectedRevision: 7,
    evict: { skill: "builtin:torchling:guide", version: hash, sourceKind: "official" },
    target: {
      skill: candidate.skill,
      version: candidate.version,
      sourceKind: "official",
      mode: "mount",
    },
  });

  // 3. Full slot -> click candidate "替换或停用安装" -> choose "仅安装并保持停用（不占槽）" -> submits mount with initialState="paused"
  const candidateBtn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "替换或停用安装",
  )!;
  await act(async () => candidateBtn.click());
  await vi.waitFor(() => expect(document.body.textContent).toContain("满槽处理方式"));
  const pausedRadio = document.body.querySelector<HTMLInputElement>(
    'input[name="torch-mount-strategy"][value="mount_paused"]',
  )!;
  await act(async () => pausedRadio.click());
  const confirmPausedBtn = [...document.body.querySelectorAll("button")].find(
    (b) => b.textContent === "仅安装并保持停用",
  )!;
  await act(async () => confirmPausedBtn.click());
  await vi.waitFor(() => expect(sentBodies).toHaveLength(3));
  expect(sentBodies[2]).toMatchObject({
    botId: "bot-1",
    action: "mount",
    skill: candidate.skill,
    version: candidate.version,
    sourceKind: "official",
    expectedRevision: 7,
    initialState: "paused",
  });

  // 4. Non-full slot (remaining > 0) -> clicking "启用进槽" on paused skill directly submits action: "resume"
  await act(async () => root.unmount());
  root.queryClient.clear();
  root = createQueryRoot(host);
  sentBodies.length = 0;
  request.mockReset().mockImplementation(async (_url, init) => {
    if (init?.method === "POST" && typeof init.body === "string") {
      sentBodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return Response.json({ revision: 8, state: "enabled" });
    }
    return Response.json({
      ...fullPayload,
      items: [activeDefaults[0]!, pausedSkill],
      slotSummary: { used: 4, limit: 5, remaining: 1 },
      projection: {
        active: [activeDefaults[0]!],
        suspended: [],
        governance: [],
        limit: 5,
        reason: "云端",
      },
    });
  });
  await renderPanel();
  const directResumeBtn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "启用进槽",
  )!;
  await act(async () => directResumeBtn.click());
  await vi.waitFor(() => expect(sentBodies).toHaveLength(1));
  expect(sentBodies[0]).toMatchObject({
    botId: "bot-1",
    action: "resume",
    skill: "paused-skill-1",
    expectedRevision: 7,
  });

  // 5. XSS safety: HTML tags in skill name/reason render strictly as plain React text
  await act(async () => root.unmount());
  root.queryClient.clear();
  root = createQueryRoot(host);
  request.mockReset().mockResolvedValue(
    Response.json({
      ...fullPayload,
      items: [
        {
          ...pausedSkill,
          name: '<img src=x onerror="alert(1)">安全测试',
          reason: "<script>alert(2)</script>暂挂说明",
        },
      ],
      slotSummary: { used: 0, limit: 5, remaining: 5 },
      projection: { active: [], suspended: [], governance: [], limit: 5, reason: "云端" },
    }),
  );
  await renderPanel();
  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector("script")).toBeNull();
  expect(host.textContent).toContain('<img src=x onerror="alert(1)">安全测试');
});
