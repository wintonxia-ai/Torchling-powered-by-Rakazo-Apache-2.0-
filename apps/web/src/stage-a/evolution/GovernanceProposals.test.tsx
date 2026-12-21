// @vitest-environment jsdom
import { deferred, flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { AuditCard } from "../live/AuditCard";
import { announce } from "../live/transport";
import { DiffViews } from "./DiffViews";
import { leaderDestination } from "./EvolutionProposalCard";
import { EvolutionProposalInbox } from "./EvolutionProposalInbox";
import { confirmed, diffSummary, historyPage, pendingPage, previewSchema } from "./schemas";

// Locked §6.2 fixtures. Keep personal rows distinct from the original four kinds.
const pending200 = {
  enabled: true,
  scopeKind: "personal_home",
  serverNow: "2026-12-18T06:00:00.000Z",
  teamId: null,
  teamName: "私人空间治理",
  totalPending: 1,
  nextCursor: null,
  items: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      scopeKind: "personal_home",
      kind: "create_ai_org",
      state: "pending",
      title: "新建 AI 组织：网站设计中心",
      summary: "创建网站设计 AI 组织、1:1 专属空间及首任主 Bot",
      targetRef: "ai_org:new:728b88bf2b67f79e",
      targetLabel: "网站设计中心",
      teamName: "私人空间治理",
      baseRevision: "0",
      baseDigest: "1111111111111111111111111111111111111111111111111111111111111111",
      diffDigest: "2222222222222222222222222222222222222222222222222222222222222222",
      requiresScopeExpansion: false,
      expiresAt: "2026-12-18T06:30:00.000Z",
      createdAt: "2026-12-18T06:00:00.000Z",
      canDecide: true,
    },
  ],
};
const history200 = {
  scopeKind: "personal_home",
  serverNow: "2026-12-18T06:15:00.000Z",
  teamId: null,
  total: 1,
  nextCursor: null,
  items: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      scopeKind: "personal_home",
      kind: "create_ai_org",
      state: "confirmed",
      title: "新建 AI 组织：网站设计中心",
      summary: "创建网站设计 AI 组织、1:1 专属空间及首任主 Bot",
      targetRef: "ai_org:new:728b88bf2b67f79e",
      targetLabel: "网站设计中心",
      teamName: "私人空间治理",
      baseRevision: "0",
      baseDigest: "1111111111111111111111111111111111111111111111111111111111111111",
      diffDigest: "2222222222222222222222222222222222222222222222222222222222222222",
      requiresScopeExpansion: false,
      expiresAt: "2026-12-18T06:30:00.000Z",
      createdAt: "2026-12-18T06:00:00.000Z",
      canDecide: false,
      decision: "confirmed",
      decidedAt: "2026-12-18T06:02:00.000Z",
      eventId: "55555555-5555-4555-8555-555555555555",
      resultRef: "ai_org:66666666-6666-4666-8666-666666666666",
      linkUrl: "/w/workbench/bot_web_design_lead_01?spaceId=space_web_design_01",
    },
  ],
};
const preview200 = {
  id: "33333333-3333-4333-8333-333333333333",
  scopeKind: "personal_home",
  kind: "create_ai_org",
  state: "pending",
  title: "新建 AI 组织：网站设计中心",
  summary: "创建网站设计 AI 组织、1:1 专属空间及首任主 Bot",
  targetRef: "ai_org:new:728b88bf2b67f79e",
  targetLabel: "网站设计中心",
  teamName: "私人空间治理",
  baseRevision: "0",
  baseDigest: "1111111111111111111111111111111111111111111111111111111111111111",
  diffDigest: "2222222222222222222222222222222222222222222222222222222222222222",
  requiresScopeExpansion: false,
  expiresAt: "2026-12-18T06:30:00.000Z",
  createdAt: "2026-12-18T06:00:00.000Z",
  canDecide: true,
  serverNow: "2026-12-18T06:01:00.000Z",
  targetUrl: "/w/org/ai-orgs",
  diffSummary: {
    kind: "create_ai_org",
    orgKind: "custom",
    orgName: "网站设计中心",
    positioning: "负责公司官网与专题页的信息架构、视觉规范与可用性评审",
    charter: "所有页面方案须以用户任务可达与明暗双主题可读性为首要准则，重大改版须经负责人确认。",
    dedicatedSpaceName: "网站设计中心",
    usedSpacesBefore: 3,
    maxSpacesPerMember: 32,
    leader: {
      templateId: "BOT-004",
      templateName: "产品经理助手",
      templateVersion: 1,
      roleId: "ROLE-004",
      roleName: "产品经理",
      customName: "网站设计主 Bot",
      botName: "网站设计主 Bot",
      initialDuties: "负责澄清官网需求、统筹视觉与交互评审并编排成员分工",
    },
    initialMembers: [
      {
        templateId: "BOT-005",
        templateName: "软件开发助手",
        templateVersion: 1,
        roleId: "ROLE-005",
        roleName: "软件开发工程师",
        customName: "前端实现专员",
        botName: "前端实现专员",
        initialDuties: "负责响应式页面组件与无障碍对比度落地",
      },
    ],
    initialWorkflowBlueprint: {
      name: "官网改版评审流",
      purpose: "先澄清架构与视觉，再输出响应式页面并验收",
      routeSource: "order",
      nodes: [
        {
          nodeId: "design_brief",
          name: "需求与线框定稿",
          assigneeSlot: 0,
          assigneeBotName: "网站设计主 Bot",
          duty: "收敛页面目标、信息层级与首屏结构",
          entry: "收到官网需求说明",
          handoff: "输出线框与验收口径交前端实现专员",
        },
      ],
      reviewNotice:
        "该流程蓝图仅作为建组织后的参考方案；建组织时仅初始化默认流，正式发布定制内部流程仍须由首任主 Bot 经意图审查（触发 05）与确认卡生效。",
    },
  },
};
const confirm200 = {
  applied: true,
  replayed: false,
  proposalId: "33333333-3333-4333-8333-333333333333",
  decisionId: "44444444-4444-4444-8444-444444444444",
  eventId: "55555555-5555-4555-8555-555555555555",
  kind: "create_ai_org",
  resultRef: "ai_org:66666666-6666-4666-8666-666666666666",
  rollbackRevision: null,
  readbackStatus: "verified",
  readback: {
    teamId: "66666666-6666-4666-8666-666666666666",
    spaceId: "space_web_design_01",
    leaderBotId: "bot_web_design_lead_01",
    leaderThreadId: "thread_web_design_lead_01",
    teamName: "网站设计中心",
    memberCount: 2,
    orgKind: "custom",
  },
  linkUrl: "/w/workbench/bot_web_design_lead_01?spaceId=space_web_design_01",
};
const orgCharterDiff = {
  kind: "org_charter",
  teamId: "66666666-6666-4666-8666-666666666666",
  teamName: "网站设计中心",
  isDefault: false,
  beforeRevision: 1,
  afterRevision: 2,
  beforeDigest: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  afterDigest: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
  beforeCharter: "所有页面方案须以用户任务可达为首要准则。",
  afterCharter:
    "所有页面方案须以用户任务可达与明暗双主题对比度达标为首要准则，改版须留前后对比截图。",
  charterDiffHunks: [
    { op: "del", line: "所有页面方案须以用户任务可达为首要准则。" },
    {
      op: "add",
      line: "所有页面方案须以用户任务可达与明暗双主题对比度达标为首要准则，改版须留前后对比截图。",
    },
  ],
  rationale: "补充明暗对比度与前后对照证据要求",
  impactNotice:
    "新纲领生效后，后续新建任务、目标与工作流的意图审查将按新版本核对；普通在途执行按原结论继续，纲领全文不常驻日常对话。",
};
const enterpriseStandardPublishDiff = {
  kind: "enterprise_standard",
  mode: "publish",
  beforeRevision: 2,
  afterRevision: 3,
  beforeVersion: "V2.0",
  afterVersion: "V2.1",
  beforeEnabled: true,
  afterEnabled: true,
  title: "企业统一规范",
  scope: "全企业私人和公共 Bot",
  beforeDigest: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
  afterDigest: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  contentDiffHunks: [
    { op: "ctx", line: "一、所有对外发送与变更须遵守最小授权原则。" },
    { op: "add", line: "二、凡涉及新增跨空间权限，必须由有权负责人勾选独立确认。" },
  ],
  fullContentPreview:
    "一、所有对外发送与变更须遵守最小授权原则。\n二、凡涉及新增跨空间权限，必须由有权负责人勾选独立确认。",
  rationale: "明确跨空间扩权独立确认底线",
  impactNotice:
    "企业规范以原则导向按需核对，不常驻日常对话全文；确认后立即成为全企业新意图审查的生效依据。",
};
const enterpriseStandardToggleDiff = {
  kind: "enterprise_standard",
  mode: "toggle",
  beforeRevision: 3,
  afterRevision: 3,
  beforeVersion: "V2.1",
  afterVersion: "V2.1",
  beforeEnabled: true,
  afterEnabled: false,
  title: "企业统一规范",
  scope: "全企业私人和公共 Bot",
  beforeDigest: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  afterDigest: "dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  contentDiffHunks: [],
  fullContentPreview:
    "一、所有对外发送与变更须遵守最小授权原则。\n二、凡涉及新增跨空间权限，必须由有权负责人勾选独立确认。",
  rationale: "修订过渡期临时停用当前规范版本",
  impactNotice: "停用后普通同事将不再看到该规范版本，新意图审查暂不引用已停用版本。",
};
const nonAdminForbidden403 = {
  ok: false,
  code: "ENTERPRISE_ADMIN_REQUIRED",
  message: "仅企业管理员可起草或发布企业规范。",
  nextAction: "如需调整企业规范，请联系企业管理员处理",
};
const demotedRevoked403 = {
  ok: false,
  code: "ACCESS_REVOKED",
  message: "当前企业管理员权限已撤销，待决规范草案已自动作废。",
  currentState: "revoked",
  nextAction: "请刷新页面核对最新权限",
};
const row = pending200.items[0]!;
const standard = {
  ...row,
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  kind: "enterprise_standard",
  targetLabel: "公司规范",
  title: "调整公司规范",
  summary: "未发布的内容",
};
const charter = {
  ...row,
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  kind: "org_charter",
  title: "调整组织纲领",
};
const props = {
  scopeKind: "personal_home" as const,
  user: "owner",
  space: "home",
  leader: "main",
  threadId: "private",
};
const json = Response.json;
const serverNow = pending200.serverNow;
const emptyHistory = { ...history200, total: 0, items: [] };
const calls: { url: string; init: RequestInit }[] = [];
let root: ReturnType<typeof createRoot>, host: HTMLDivElement, client: QueryClient;
let route: (url: string, init: RequestInit) => Response | Promise<Response> | undefined;
const findTeam = vi.fn(async () => null);
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  route = () => undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const response = route(url, init);
    if (response) return response;
    if (url.includes("/history?")) return json(emptyHistory);
    if (url.endsWith("/preview")) return json(preview200);
    if (url.endsWith("/confirm")) return json(confirm200);
    return json(pending200);
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  client.clear();
  calls.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function settle() {
  await act(async () => {
    await flush();
    await flush();
  });
}
async function draw(next = props, view?: "composer" | "history") {
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value={next.user}>
          <EvolutionProposalInbox {...next} findTeam={findTeam} view={view} />
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
}
function button(name: string) {
  const el = [...document.querySelectorAll("button")].find((b) => b.textContent === name);
  if (!el) throw Error(name + " 未找到 " + document.body.textContent);
  return el;
}
async function click(name: string) {
  await act(async () => button(name).click());
  await settle();
}
it("accepts the frozen contracts and rejects mixed scopes and mismatched readbacks", () => {
  expect(pendingPage.parse(pending200)).toEqual(pending200);
  expect(historyPage.parse(history200)).toEqual(history200);
  expect(previewSchema.parse(preview200)).toEqual(preview200);
  expect(confirmed.parse(confirm200)).toEqual(confirm200);
  expect(confirmed.safeParse({ ...confirm200, resultRef: "ai_org:wrong" }).success).toBe(false);
  expect(historyPage.safeParse({ ...history200, teamId: confirm200.readback.teamId }).success).toBe(
    false,
  );
  expect(
    pendingPage.safeParse({ ...pending200, items: [{ ...row, scopeKind: "ai_org" }] }).success,
  ).toBe(false);
  expect(pendingPage.safeParse({ ...pending200, items: [{ ...row, kind: "skill" }] }).success).toBe(
    false,
  );
  expect(previewSchema.safeParse({ ...preview200, kind: "org_charter" }).success).toBe(false);
});
it("renders all 16 initial assignments and the reference-only workflow", () => {
  const d = preview200.diffSummary;
  const initialMembers = Array.from({ length: 15 }, (_, i) => ({
    ...d.initialMembers[0],
    customName: "专员" + i,
    botName: "专员" + i,
  }));
  const html = renderToStaticMarkup(
    <DiffViews diff={diffSummary.parse({ ...d, initialMembers })} />,
  );
  expect(html).toContain("16 人");
  expect(html).toContain("专员14");
  expect(html).toContain(d.initialWorkflowBlueprint.reviewNotice);
  expect(
    diffSummary.safeParse({ ...d, initialMembers: [...initialMembers, initialMembers[0]] }).success,
  ).toBe(false);
});
it("confirms once from personal chat, keeps the review locked and offers the exact destinations", async () => {
  const late = deferred<Response>();
  route = (url) => (url.endsWith("/confirm") ? late.promise : undefined);
  await draw();
  expect(calls.filter((c) => c.url.includes("member-confirmations"))).toHaveLength(0);
  const urls = calls.map((c) => new URL(c.url, "http://localhost").searchParams);
  expect(urls).toHaveLength(2);
  for (const params of urls) {
    expect(params.get("scopeKind")).toBe("personal_home");
    expect(params.get("spaceId")).toBe("home");
    expect(params.has("teamId")).toBe(false);
  }
  expect(urls.some((p) => p.get("leader") === "main" && p.get("threadId") === "private")).toBe(
    true,
  );
  await click("核对差异");
  expect(document.body.textContent).toContain("产品经理助手");
  expect(document.body.textContent).toContain("网站设计主 Bot");
  await click("确认创建");
  expect(button("取消").disabled).toBe(true);
  await act(async () =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
  );
  expect(document.querySelector("[role=dialog]")).toBeTruthy();
  route = (url) => (url.includes("proposals?") ? json({ ...pending200, items: [] }) : undefined);
  await act(async () => announce("refresh"));
  await settle();
  expect(button("提交中…").disabled).toBe(true);
  await act(async () => late.resolve(json(confirm200)));
  await settle();
  expect(host.textContent).toContain("组织已建成");
  expect(button("进入新组织主 Bot 会话")).toBeTruthy();
  expect(host.querySelector("a")?.getAttribute("href")).toBe(
    "/w/org/ai-orgs?teamId=" + confirm200.readback.teamId,
  );
  expect(calls.filter((c) => c.init.method === "POST")).toHaveLength(1);
  expect(calls.every((c) => !c.url.includes("member-confirmations"))).toBe(true);
});
it("requires the exact account, space, team and primary conversation before navigation", () => {
  const { teamId, leaderBotId, spaceId } = confirm200.readback;
  const directory = {
    uid: props.user,
    admin: false,
    people: [],
    publicBots: [],
    bots: [],
    spaces: [{ id: spaceId, name: "网站", kind: "ai-organization" }],
  };
  const roster = {
    uid: props.user,
    personal: [],
    supervision: [],
    organizations: [
      {
        teamId,
        spaceId,
        name: "网站",
        bots: [
          {
            leader: true,
            mode: "organization" as const,
            botId: leaderBotId,
            teamId,
            spaceId,
            name: "设计",
            serviceSpaceId: null,
            assignmentId: null,
            label: "主",
            color: "",
            avatarSet: "organic" as const,
            shape: null,
            avatarUrl: null,
            lastVisibleActivityAt: null,
            preview: "",
            unread: 0,
          },
        ],
      },
    ],
  };
  expect(leaderDestination(props.user, teamId, spaceId, leaderBotId, roster, directory)).toBe(
    confirm200.linkUrl,
  );
  expect(
    leaderDestination(props.user, teamId, spaceId, "previous", roster, directory),
  ).toBeUndefined();
  expect(
    leaderDestination("other", teamId, spaceId, leaderBotId, roster, directory),
  ).toBeUndefined();
});
it("moves personal results out of the composer and keeps frozen decisions accessible", async () => {
  route = (url) =>
    url.includes("/history?")
      ? json(history200)
      : json({ ok: false, code: "FEATURE_DISABLED", message: "关停" }, { status: 403 });
  await draw(props, "composer");
  expect(host.childElementCount).toBe(0);
  await draw(props, "history");
  expect(button("查看差异")).toBeTruthy();
  expect(host.textContent).toContain("审计详情");
  expect(host.textContent?.match(/审计详情/g)).toHaveLength(1);
  expect(findTeam).not.toHaveBeenCalled();
  expect(calls.every((c) => c.init.method === "GET")).toBe(true);
});
it("cold starts with read-only personal history when the write feature is off", async () => {
  route = (url) =>
    url.includes("/history?")
      ? json(history200)
      : url.endsWith("/record")
        ? json({
            ...history200.items[0],
            serverNow,
            deciderName: "本人",
            rollbackRevision: null,
            diffSummary: preview200.diffSummary,
          })
        : json({ ok: false, code: "FEATURE_DISABLED", message: "关停" }, { status: 403 });
  await draw();
  expect(findTeam).not.toHaveBeenCalled();
  await click("查看差异");
  expect(document.body.textContent).toContain("冻结记录");
  expect(document.body.textContent).not.toContain("确认创建");
  expect(calls.every((c) => c.init.method === "GET")).toBe(true);
});
it.each([
  [charter, orgCharterDiff, "确认调整", "所有页面方案须以用户任务可达为首要准则。"],
  [standard, enterpriseStandardPublishDiff, "确认发布", "逐行变更"],
  [standard, enterpriseStandardToggleDiff, "确认停用", "规范全文"],
  [
    standard,
    { ...enterpriseStandardToggleDiff, beforeEnabled: false, afterEnabled: true },
    "确认启用",
    "规范全文",
  ],
] as const)(
  "previews and submits scoped governance changes %#",
  async (item, diff, action, copy) => {
    route = (url) =>
      url.includes("proposals?")
        ? json({ ...pending200, items: [item] })
        : url.endsWith("/preview")
          ? json({ ...preview200, ...item, diffSummary: diff })
          : url.endsWith("/confirm")
            ? json({
                ...confirm200,
                kind: item.kind,
                proposalId: item.id,
                linkUrl: "/w/org",
                readback: {},
              })
            : undefined;
    await draw();
    await click("核对差异");
    expect(document.body.textContent).toContain(copy);
    await click(action);
    expect(host.textContent).toContain(
      item.kind === "org_charter" ? "组织纲领已更新" : "企业规范变更已生效",
    );
  },
);
it.each([nonAdminForbidden403, demotedRevoked403])(
  "removes only the denied row after $code",
  async (problem) => {
    route = (url) =>
      url.includes("proposals?")
        ? json({ ...pending200, items: [standard, row] })
        : url.endsWith("/preview")
          ? json(problem, { status: 403 })
          : undefined;
    await draw();
    await click("核对差异");
    expect(host.textContent).toContain(row.title);
    expect(host.textContent).not.toContain(standard.summary);
    expect(host.textContent).not.toContain(problem.code);
  },
);
it("withdraws sensitive content on a push and discards late responses before a new grant", async () => {
  const late = deferred<Response>();
  let items = [standard, row];
  route = (url) =>
    url.includes("proposals?")
      ? json({ ...pending200, items })
      : url.endsWith("/preview")
        ? late.promise
        : undefined;
  await draw();
  await click("核对差异");
  items = [row];
  await act(async () => announce("refresh"));
  await settle();
  await act(async () =>
    late.resolve(json({ ...preview200, ...standard, diffSummary: enterpriseStandardPublishDiff })),
  );
  await settle();
  expect(document.body.textContent).not.toContain(standard.summary);
  expect(document.querySelector("[role=dialog]")).toBeNull();
  expect(host.textContent).toContain(row.title);
  items = [{ ...standard, id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }, row];
  await act(async () => announce("refresh"));
  await settle();
  expect(host.textContent).toContain(standard.summary);
});
it("drops the previous account's private response after a scope switch", async () => {
  const late = deferred<Response>();
  route = (url) => (url.includes("proposals?") ? late.promise : undefined);
  await draw();
  route = (url) => (url.includes("proposals?") ? json({ ...pending200, items: [] }) : undefined);
  await draw({ ...props, user: "other", space: "elsewhere", threadId: "new", leader: "different" });
  await act(async () => late.resolve(json(pending200)));
  await settle();
  expect(host.textContent).toBe("");
});
it.each(["evo_create_ai_org", "evo_org_charter", "evo_enterprise_standard"])(
  "localizes %s without internal fields",
  (change) => {
    const card = {
      change,
      eventId: confirm200.eventId,
      at: serverNow,
      actor: "owner",
      target: "enterprise_standard",
      versionText: "ERROR_READBACK",
      difference: '{"kind":"ai_org"}',
    };
    const html = renderToStaticMarkup(<AuditCard card={card} />);
    expect(html).not.toMatch(/owner|enterprise_standard|ERROR_READBACK|ai_org|kind|[{}]/);
    expect(html).toContain("审计详情");
  },
);

it.each([200, 403])("rechecks a standard after refresh beats its decision (%i)", async (status) => {
  const post = deferred<Response>();
  const history = deferred<Response>();
  let finished = false;
  route = (url) => {
    if (url.includes("proposals?")) return json({ ...pending200, items: [standard, row] });
    if (url.endsWith("/preview"))
      return json({ ...preview200, ...standard, diffSummary: enterpriseStandardPublishDiff });
    if (url.endsWith("/confirm") || url.endsWith("/reject")) return post.promise;
    if (url.includes("/history?") && finished && status === 200) return history.promise;
  };
  await draw();
  await click("核对差异");
  await click(status === 200 ? "确认发布" : "拒绝");
  await act(async () => announce("refresh"));
  await settle();
  expect(document.body.textContent).not.toContain(standard.summary);
  expect(host.textContent).toContain(row.title);
  const before = calls.length;
  finished = true;
  await act(async () =>
    post.resolve(
      status === 403
        ? json(demotedRevoked403, { status })
        : json({
            ...confirm200,
            kind: standard.kind,
            proposalId: standard.id,
            linkUrl: "/w/org",
            readback: {},
          }),
    ),
  );
  await settle();
  expect(calls.slice(before).some(({ url }) => url.includes("proposals?"))).toBe(true);
  expect(calls.slice(before).some(({ url }) => url.includes("/history?"))).toBe(true);
  expect(document.body.textContent).not.toContain(standard.summary);
  if (status === 200) {
    await act(async () =>
      history.resolve(
        json({
          ...history200,
          items: [
            {
              ...history200.items[0],
              ...standard,
              state: "confirmed",
              canDecide: false,
              targetLabel: "按最新权限回查的发布记录",
              linkUrl: "/w/org",
            },
          ],
        }),
      ),
    );
    await settle();
    expect(host.querySelector("details")?.textContent).toContain("按最新权限回查的发布记录");
  } else {
    expect(host.textContent).toContain("权限已撤销");
    await act(async () => announce("refresh"));
    await settle();
  }
  expect(document.body.textContent).not.toContain(standard.summary);
  expect(host.textContent).toContain(row.title);
  expect(calls.filter(({ init }) => init.method === "POST")).toHaveLength(1);
});
