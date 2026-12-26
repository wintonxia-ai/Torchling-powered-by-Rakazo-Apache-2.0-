// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { EvolutionProposalInbox } from "../../stage-a/evolution/EvolutionProposalInbox";
import { EnterpriseAccess } from "../enterprise-access";
import { WorkbenchChatArea } from "./chat-area";
import type { WorkbenchController } from "./use-workbench-controller";

vi.hoisted(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
});
vi.mock("./use-insight", () => ({
  useInsight: () => ({ data: { data: { spaceId: "home", available: true } }, isError: false }),
}));
vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({ lastMessages: "/w/messages?thread=previous" }),
  usePersonalBotKind: () => null,
}));
vi.mock("../../pages/shell/chat/transcript", () => ({ Transcript: () => <div>消息列表</div> }));
vi.mock("../../pages/shell/chat/CompanyPrivateChat", () => ({ CompanyPrivateChat: () => null }));
vi.mock("../../pages/shell/composer/chat-composer-area", () => ({ ChatComposerArea: () => null }));
vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));
vi.mock("../../components/call/CallCard", () => ({ CallReturnBar: () => null }));

const pending = {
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
const preview = {
  ...pending.items[0],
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
const confirmed = {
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

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const calls: { url: string; method: string }[] = [];

function proposalCalls() {
  return calls.filter((call) => call.url.includes("/api/v1/torchling/stage-a/evolution-proposals"));
}

// Mirrors workspace-context: live header plus the catalog JSON field.
function accessFromWorkspaces(catalog: {
  uid: string;
  admin: boolean;
  evolutionEnabled?: boolean;
}) {
  return {
    uid: catalog.uid,
    admin: catalog.admin,
    evolutionEnabled: catalog.evolutionEnabled === true,
  };
}

beforeEach(() => {
  calls.length = 0;
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? "GET" });
    if (url.includes("/api/v1/torchling/stage-a/evolution-proposals/history"))
      return Response.json({
        scopeKind: "personal_home",
        serverNow: pending.serverNow,
        teamId: null,
        total: 0,
        items: [],
        nextCursor: null,
      });
    if (url.endsWith("/preview")) return Response.json(preview);
    if (url.endsWith("/confirm")) return Response.json(confirmed);
    if (url.includes("/api/v1/torchling/stage-a/evolution-proposals"))
      return Response.json(pending);
    return Response.json({});
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const active = {
  id: "main",
  name: "示例助手",
  threadId: "thread",
  color: BOT_COLORS[0],
  spaceId: "home",
};
const workbench = {
  userId: "member",
  active,
  activeSnapshot: { threadId: active.threadId, botId: active.id, messages: [{ id: "m1" }] },
  spaces: [{ id: "home", personalMainBotId: "main", personalVault: true }],
  composer: { transcriptProps: {}, sendMessage: vi.fn() },
  chatPreferences: {},
  view: { resolveMemberName: () => undefined, artifactTarget: {} },
  focusComposer: vi.fn(),
  thread: { resetHistory() {}, messageScroll: { current: null } },
  read: {},
  computerControls: {},
  refreshBots: async () => {},
  refreshAgentSkills: vi.fn(),
  agentSkills: [],
  composerRunning: false,
} as unknown as WorkbenchController;

async function renderWorkbench(catalog: {
  uid: string;
  admin: boolean;
  evolutionEnabled?: boolean;
}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value={catalog.uid}>
          <EnterpriseAccess.Provider value={accessFromWorkspaces(catalog)}>
            <MemoryRouter initialEntries={["/w/workbench"]}>
              <WorkbenchChatArea {...workbench} embedded />
            </MemoryRouter>
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
}

it("does not fetch personal proposals when the member catalog still reports evolutionEnabled false", async () => {
  await renderWorkbench({ uid: "member", admin: false, evolutionEnabled: false });
  await act(flush);
  await act(flush);
  expect(proposalCalls()).toHaveLength(0);
  expect(host.querySelector('[data-proposal="create_ai_org"]')).toBeNull();
});

it("lets a regular member fetch and render a pending create_ai_org card on the personal home Bot", async () => {
  await renderWorkbench({ uid: "member", admin: false, evolutionEnabled: true });
  await vi.waitFor(async () => {
    await act(flush);
    expect(proposalCalls().some((call) => call.url.includes("scopeKind=personal_home"))).toBe(true);
    expect(host.querySelector('[data-proposal="create_ai_org"]')).toBeTruthy();
  });
  expect(host.textContent).toContain("新建 AI 组织：网站设计中心");
  const review = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === "核对差异",
  );
  expect(review).toBeTruthy();
  await act(async () => review!.click());
  await vi.waitFor(async () => {
    await act(flush);
    expect(document.body.textContent).toContain("确认创建");
  });
  const confirm = [...document.querySelectorAll("button")].find(
    (node) => node.textContent === "确认创建",
  );
  await act(async () => confirm!.click());
  await vi.waitFor(() => {
    expect(
      proposalCalls().some((call) => call.method === "POST" && call.url.endsWith("/confirm")),
    ).toBe(true);
  });
});

it("still blocks a regular member from fetching org-scoped evolution proposals", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="member">
          <EnterpriseAccess.Provider
            value={accessFromWorkspaces({ uid: "member", admin: false, evolutionEnabled: true })}
          >
            <EvolutionProposalInbox
              user="member"
              space="org-space"
              teamId="11111111-1111-4111-8111-111111111111"
              leader="lead"
              threadId="thread"
              legacy="普通会话"
            />
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await act(flush);
  await act(flush);
  expect(proposalCalls()).toHaveLength(0);
  expect(host.textContent).toContain("普通会话");
});
