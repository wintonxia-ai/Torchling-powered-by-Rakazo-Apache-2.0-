// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { EnterpriseModelPicker } from "../../pages/shell/chat/EnterpriseModelPicker";
import { PublicBotGuide } from "../../pages/shell/chat/PublicBotGuide";
import { ChatComposerArea } from "../../pages/shell/composer/chat-composer-area";
import { useQuickBar } from "../../pages/shell/composer-v4/useQuickBar";
import type { Directory } from "../directory";
import { EnterpriseAccess } from "../enterprise-access";
import { Messages } from "../Messages";
import { ServiceContext } from "./insight-panels";
import {
  extractPublicBotSkills,
  PublicBotManageDialog,
  PublicBotWorkbenchRail,
  sanitizePublicBotText,
} from "./public-bot-details";

vi.hoisted(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubEnv("VITE_TORCHLING_ISOLATED_GOVERNANCE", undefined);
});

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({ i18n, t: (parts: TemplateStringsArray) => parts.join("") }),
  Trans: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@rakazo/chat-ui/web", () => ({
  ChatMarkdown: ({ children }: { children: string }) => <div>{children}</div>,
}));
vi.mock("../../pages/torchling/ConversationPanel", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../pages/torchling/ConversationPanel")>();
  return {
    ...actual,
    Timestamp: () => null,
  };
});
vi.mock("../../pages/shell/composer/composer", () => ({
  Composer: ({ modelPicker }: { modelPicker: ReactNode }) => (
    <div data-testid="mock-composer">{modelPicker}</div>
  ),
}));
vi.mock("../../pages/shell/composer/composer-harness-picker", () => ({
  ComposerHarnessPicker: () => null,
}));
vi.mock("../../pages/shell/composer/composer-model-picker", () => ({
  ComposerModelPicker: () => <span data-testid="personal-model-picker">个人模型</span>,
}));
vi.mock("../../lib/calls/voice-consent", () => ({ promptDataConsent: vi.fn() }));
vi.mock("../../pages/settings/EnterpriseStandardsSettings", () => ({
  BotEnterpriseStandard: () => null,
}));

const insightMock = vi.hoisted(() => ({
  data: {
    spaceId: "shared-space",
    data: {
      conversationId: "conv-1",
      name: "行政物业服务专员",
      label: "公共岗",
      owned: false,
      persona:
        "负责处理车位租赁与工单通知（parking.lease.submitted），提供办公区物业服务，按需 skill_read 校验 dbe0270a503b。",
      roles: [
        {
          name: "公共服务专员",
          fields: [
            "办公区日常物业与车位服务",
            "受理车位申请 parking.lease.submitted 与报修登记，指引员工办理日常行政事项",
            "仅限公司员工",
            "回复清晰准确",
            "费用报销指引、skill_read、车位租赁办理、dbe0270a503b",
            "",
          ],
        },
      ],
      rules: [{ source: "企业规范", version: "第 3 版" }],
      active: [],
      archive: [],
      excluded: 0,
      goals: [],
      tasks: [],
      nodes: [],
      audit: {
        source: "prepared" as const,
        model: "自动路由",
        dynamicSkills: 2,
        constraints: 0,
        history: 4,
        memory: 0,
        system: 3,
      },
      topics: [
        {
          id: "topic-1",
          state: "active" as const,
          count: 2,
          revision: 0,
          at: "2026-12-25T10:00:00Z",
          title: "如何申请地下车位月卡",
          summary: "提交车牌号与工号后 1 个工作日审核完成",
          points: ["请问怎么申请地下车位？", "请提供车牌号与工号，我们为您登记。"],
        },
      ],
    },
  },
}));

vi.mock("./use-insight", () => ({
  useInsight: () => ({ data: insightMock.data, isError: false, revoked: false }),
  route: () => "context",
  revokeInsight: vi.fn(),
}));

const policyState = vi.hoisted(() => ({
  data: {
    kind: "shared",
    spaceId: "shared-space",
    conversationId: "conv-1",
    canEdit: false,
    connectors: [],
    mentions: [],
    skills: [
      { id: "s1", version: "1", name: "车位租赁办理", key: "torchling-role-parking" },
      { id: "s2", version: "1", name: "skill_read", key: "skill_read" },
      { id: "s3", version: "1", name: "dbe0270a503b", key: "dbe0270a503b" },
    ],
  } as {
    kind?: string;
    spaceId?: string;
    conversationId?: string;
    threadId?: string;
    canEdit?: boolean;
    connectors: string[];
    mentions?: { id: string; name: string; kind: string }[];
    skills: { id: string; version: string; name: string; key: string; description?: string }[];
  },
  isLoading: false,
  isError: false,
  isPending: false,
  refetch: vi.fn(),
}));

vi.mock("../../pages/torchling/permissions/client", () => ({
  usePolicy: () => ({ query: policyState }),
  api: vi.fn(),
  modeName: {},
}));

const replyProfileState = vi.hoisted(() => ({
  label: "自动路由",
  routing: "自动",
}));

vi.mock("../../lib/models/reply-model", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/models/reply-model")>();
  return {
    ...actual,
    useReplyProfile: () => replyProfileState,
  };
});

const workspaceData: Directory = {
  uid: "emp-1",
  admin: false,
  people: [],
  bots: [],
  spaces: [{ id: "shared-space", kind: "shared", name: "公共服务" }],
  publicBots: [{ id: "pub-parking", name: "行政物业与园区综合服务专员" }],
  posts: [],
};

vi.mock("../workspace-context", () => ({
  useWorkspace: () => ({
    data: workspaceData,
    activeSpaceId: null,
  }),
  useWorkspaceHome: () => "home-space",
}));

async function press(el: Element) {
  const opts = { bubbles: true, cancelable: true, button: 0 };
  await act(async () => {
    el.dispatchEvent(new PointerEvent("pointerdown", opts));
    el.dispatchEvent(new MouseEvent("mousedown", opts));
  });
  await act(async () => {
    el.dispatchEvent(new MouseEvent("mouseup", opts));
    (el as HTMLElement).click();
  });
}

beforeEach(() => {
  vi.stubEnv("VITE_TORCHLING_V3", "1");
  vi.stubEnv("VITE_TORCHLING_ISOLATED_GOVERNANCE", undefined);
  i18n.load("zh-CN", {});
  i18n.activate("zh-CN");
  policyState.data = {
    kind: "shared",
    spaceId: "shared-space",
    conversationId: "conv-1",
    canEdit: false,
    connectors: [],
    mentions: [],
    skills: [
      { id: "s1", version: "1", name: "车位租赁办理", key: "torchling-role-parking" },
      { id: "s2", version: "1", name: "skill_read", key: "skill_read" },
      { id: "s3", version: "1", name: "dbe0270a503b", key: "dbe0270a503b" },
    ],
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Screen 1: Public & shared project Bots hide the bottom model picker", () => {
  it("EnterpriseModelPicker returns null when publicChat or projectId is set", () => {
    const client = new QueryClient();
    const wrap = (node: ReactNode) =>
      renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <QueryUserProvider value="admin-1">
            <SpaceRpcProvider spaceId="home">{node}</SpaceRpcProvider>
          </QueryUserProvider>
        </QueryClientProvider>,
      );
    expect(wrap(<EnterpriseModelPicker bot="pub-1" publicChat />)).toBe("");
    expect(wrap(<EnterpriseModelPicker bot="proj-1" projectId="proj-space" />)).toBe("");
    client.clear();
  });

  it("ChatComposerArea hides model picker when allowModelPicker=false even for enterprise admin, and keeps it for private Bot", () => {
    const client = new QueryClient();
    const renderArea = (allowModelPicker: boolean) =>
      renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <QueryUserProvider value="admin-1">
            <EnterpriseAccess.Provider value={{ uid: "admin-1", admin: true }}>
              <SpaceRpcProvider spaceId="home">
                <ChatComposerArea
                  {...({
                    composer: { replyQuotes: [], sending: false },
                    meId: "admin-1",
                    inGroup: false,
                    active: { id: "bot-1", spaceId: "home", name: "测试 Bot" },
                    allowModelPicker,
                    modelPicker: {},
                  } as unknown as ComponentProps<typeof ChatComposerArea>)}
                />
              </SpaceRpcProvider>
            </EnterpriseAccess.Provider>
          </QueryUserProvider>
        </QueryClientProvider>,
      );
    expect(renderArea(false)).not.toContain('data-testid="bot-model"');
    expect(renderArea(true)).toContain('data-testid="bot-model"');
    client.clear();
  });
});

describe("Screen 2: Public Bot slash menu retains only 压缩上下文 (+ bound official skills) and removes 教它做任务/目标/计划", () => {
  it.each([
    { label: "service channel", channel: "service" as const, kind: "shared" },
    { label: "project kind", channel: undefined, kind: "project" },
    { label: "shared kind", channel: undefined, kind: "shared" },
    { label: "explicit disallow", channel: undefined, kind: "private", allowWorkbenchModes: false },
  ])(
    "omits 教它做任务/目标/计划 and keeps 压缩上下文 + official skills for $label",
    async ({ channel, kind, allowWorkbenchModes }) => {
      vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
      policyState.data = {
        ...policyState.data,
        kind,
        skills: [{ id: "s1", version: "1", name: "车位租赁办理", key: "torchling-role-parking" }],
      };
      const host = document.body.appendChild(document.createElement("div"));
      const root = createQueryRoot(host);
      function Harness() {
        const bar = useQuickBar({
          botId: "pub-1",
          channel,
          allowWorkbenchModes,
          text: "",
          change: vi.fn(),
          field: { current: null },
        });
        return (
          <>
            {bar.toolbar}
            {bar.info}
          </>
        );
      }
      try {
        await act(async () =>
          root.render(
            <QueryUserProvider value="emp-1">
              <EnterpriseAccess.Provider value={{ uid: "emp-1", admin: false }}>
                <Harness />
              </EnterpriseAccess.Provider>
            </QueryUserProvider>,
          ),
        );
        await press(host.querySelector<HTMLButtonElement>('[aria-label="技能与指令"]')!);
        const menu = host.querySelector('section[aria-label="快捷操作"]')!;
        expect(menu.textContent).toContain("压缩上下文");
        expect(menu.textContent).toContain("车位租赁办理");
        expect(menu.textContent).not.toContain("教它做任务");
        expect(menu.textContent).not.toContain("目标");
        expect(menu.textContent).not.toContain("计划");
      } finally {
        await act(async () => root.unmount());
        root.queryClient.clear();
        host.remove();
      }
    },
  );

  it.each([true, false])("labels the member menu with mail access %s", async (mail) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    policyState.data.mentions = [{ id: "peer", name: "测试同事", kind: "同事" }];
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    function Harness() {
      return useQuickBar({
        botId: "pub-1",
        channel: "service",
        text: "@",
        caret: 1,
        mailMention: mail ? vi.fn() : undefined,
        change: vi.fn(),
        field: { current: null },
      }).toolbar;
    }
    try {
      await act(async () =>
        root.render(
          <QueryUserProvider value="emp-1">
            <EnterpriseAccess.Provider value={{ uid: "emp-1", admin: false }}>
              <Harness />
            </EnterpriseAccess.Provider>
          </QueryUserProvider>,
        ),
      );
      const menu = host.querySelector('section[aria-label="快捷操作"]')!;
      expect(menu.textContent).toContain("测试同事");
      expect(menu.textContent).toContain(mail ? "邮件与成员" : "成员");
      if (!mail) expect(host.textContent).not.toContain("邮件");
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });

  it("retains 目标/教它做任务/计划 on a personal private Bot", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    policyState.data = { ...policyState.data, kind: "private", threadId: "thread-1", skills: [] };
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    function Harness() {
      const bar = useQuickBar({
        botId: "private-main",
        text: "",
        change: vi.fn(),
        field: { current: null },
      });
      return bar.toolbar;
    }
    try {
      await act(async () =>
        root.render(
          <QueryUserProvider value="emp-1">
            <EnterpriseAccess.Provider value={{ uid: "emp-1", admin: false }}>
              <Harness />
            </EnterpriseAccess.Provider>
          </QueryUserProvider>,
        ),
      );
      await press(host.querySelector<HTMLButtonElement>('[aria-label="技能与指令"]')!);
      const menu = host.querySelector('section[aria-label="快捷操作"]')!;
      expect(menu.textContent).toContain("压缩上下文");
      expect(menu.textContent).toContain("目标");
      expect(menu.textContent).toContain("教它做任务");
      expect(menu.textContent).toContain("计划");
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });
});

describe("Screen 3: Public Bot /w/messages right-side details purification", () => {
  it("sanitizes dev jargon, raw event identifiers, skill_read, and 12-char hashes into plain text", () => {
    const cleaned = sanitizePublicBotText(
      "受理 parking.lease.submitted 车位租赁申请，第 3 层六栏要点，按需 skill_read，下轮预组装，哈希 dbe0270a503b。",
    );
    expect(cleaned).toContain("车位租赁申请");
    expect(cleaned).not.toMatch(
      /parking\.lease\.submitted|skill_read|第\s*3\s*层|六栏要点|下轮预组装|dbe0270a503b/i,
    );
    expect(
      extractPublicBotSkills({
        composerSkills: policyState.data.skills,
        roleSkillFields: ["费用报销指引、skill_read、dbe0270a503b"],
      }),
    ).toEqual(["车位租赁办理", "费用报销指引"]);
  });

  it("renders 3 read-only cards without the legacy history panel with zero dev jargon for normal employees", () => {
    const client = new QueryClient();
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <QueryUserProvider value="emp-1">
            <ServiceContext uid="emp-1" bot="pub-parking" admin={false} />
          </QueryUserProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    for (const expected of [
      "岗位能帮你做什么",
      "已开通能力 / 技能",
      "车位租赁办理",
      "费用报销指引",
      "运行说明（只读）",
      "当前模型",
      "自动路由（管理员设定）",
      "企业规范",
      "第 3 版",
    ]) {
      expect(html).toContain(expected);
    }
    for (const forbidden of [
      "历史话题",
      "如何申请地下车位月卡",
      "生效认知与规范概览",
      "0 条认知",
      "排除 0 版",
      "第 3 层六栏要点",
      "性格走后台调度控制",
      "日常对话不全文注入",
      "下轮预组装",
      "skill_read",
      "parking.lease.submitted",
      "dbe0270a503b",
      "技术诊断（仅管理员）",
    ]) {
      expect(html).not.toContain(forbidden);
    }
    client.clear();
  });

  it("folds 技术诊断（仅管理员） collapsed at the bottom only when admin === true", () => {
    const client = new QueryClient();
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <QueryUserProvider value="admin-1">
            <ServiceContext uid="admin-1" bot="pub-parking" admin />
          </QueryUserProvider>
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(host.querySelector('[data-testid="public-bot-duties-card"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="public-bot-skills-card"]')).toBeTruthy();
    expect(host.querySelector('[data-testid="public-bot-runtime-card"]')).toBeTruthy();
    const diag = host.querySelector<HTMLDetailsElement>('[data-testid="admin-tech-diagnostics"]')!;
    expect(diag).toBeTruthy();
    expect(diag.hasAttribute("open")).toBe(false);
    expect(diag.querySelector("summary")?.textContent).toContain("技术诊断（仅管理员）");
    client.clear();
  });

  it("renders Messages right sidebar with untruncated full name, side-by-side 置顶/静音 buttons, and 3 read-only cards for normal employee", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("file-spaces/overview")) {
          return Response.json({
            uid: "emp-1",
            spaces: [{ kind: "shared", bots: [{ id: "pub-parking", status: "在岗" }] }],
          });
        }
        if (url.endsWith("/dialogues")) {
          return Response.json({ uid: "emp-1", items: [], prefs: [] });
        }
        if (url.includes("service-previews")) {
          return Response.json({ uid: "emp-1", spaceId: null, items: [] });
        }
        if (url.includes("/private-chat")) {
          return Response.json({
            uid: "emp-1",
            bot: "pub-parking",
            canSend: true,
            canUpload: true,
            reviewer: false,
            representative: true,
            turns: [
              {
                id: "1",
                text: "怎么申请地下车位？",
                answer: "请提交车牌号与工号。",
                state: "done",
                createdAt: "2026-12-25T10:00:00Z",
              },
            ],
            guide: {
              description: "处理 parking.lease.submitted 车位与园区行政咨询",
              color: "#0f766e",
              avatarSet: "rakazo",
              responsibilities: "协助员工办理车位租赁与门禁登记",
              collaboration: "",
              example: "",
              revision: 1,
              canEdit: false,
              canManageReaders: false,
            },
          });
        }
        return Response.json({ items: [], invitations: [] });
      }),
    );

    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    try {
      await act(async () =>
        root.render(
          <QueryUserProvider value="emp-1">
            <EnterpriseAccess.Provider value={{ uid: "emp-1", admin: false }}>
              <SpaceRpcProvider spaceId={null}>
                <MemoryRouter initialEntries={["/w/messages?bot=pub-parking"]}>
                  <Messages />
                </MemoryRouter>
              </SpaceRpcProvider>
            </EnterpriseAccess.Provider>
          </QueryUserProvider>,
        ),
      );
      await vi.waitFor(async () => {
        await act(flush);
        expect(host.querySelector('[data-testid="session-quick-actions"]')).toBeTruthy();
      });
      const detailAside = host.querySelector('aside[aria-label="会话资料"]')!;
      const nameEl = detailAside.querySelector('[data-testid="session-detail-name"]')!;
      expect(nameEl.textContent).toBe("行政物业与园区综合服务专员");
      expect(nameEl.className).not.toContain("truncate");
      const quickRow = detailAside.querySelector('[data-testid="session-quick-actions"]')!;
      expect(quickRow.className).toContain("grid-cols-2");
      const quickButtons = [...quickRow.querySelectorAll("button")].map((b) => b.textContent);
      expect(quickButtons).toEqual(["置顶", "静音"]);
      expect(detailAside.textContent).toContain("岗位能帮你做什么");
      expect(detailAside.textContent).toContain("已开通能力 / 技能");
      expect(detailAside.textContent).toContain("运行说明（只读）");
      expect(detailAside.textContent).toContain("自动路由（管理员设定）");
      expect(detailAside.textContent).not.toContain("历史话题");
      await vi.waitFor(() =>
        expect(host.querySelector('[data-testid="thread-tab-bar"]')).toBeTruthy(),
      );
      expect(detailAside.textContent).not.toMatch(
        /生效认知与规范概览|第\s*3\s*层六栏要点|下轮预组装|skill_read|parking\.lease\.submitted|技术诊断（仅管理员）/,
      );
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });
});

describe("W4B-A-UX-02: Public Bot empty-state subtitle and guide read-only sanitization", () => {
  it("sanitizes raw dotted event keys in CompanyPrivateChat empty-state subtitle", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("file-spaces/overview")) {
          return Response.json({
            uid: "emp-1",
            spaces: [{ kind: "shared", bots: [{ id: "pub-parking", status: "在岗" }] }],
          });
        }
        if (url.endsWith("/dialogues")) {
          return Response.json({ uid: "emp-1", items: [], prefs: [] });
        }
        if (url.includes("service-previews")) {
          return Response.json({ uid: "emp-1", spaceId: null, items: [] });
        }
        if (url.includes("/private-chat")) {
          return Response.json({
            uid: "emp-1",
            bot: "pub-parking",
            canSend: true,
            canUpload: true,
            reviewer: false,
            representative: true,
            turns: [],
            guide: {
              description:
                "负责处理 parking.lease.submitted 车位租赁申请，按需 skill_read 核验 dbe0270a503b。",
              color: "#0f766e",
              avatarSet: "rakazo",
              responsibilities: "",
              collaboration: "",
              example: "",
              revision: 1,
              canEdit: false,
              canManageReaders: false,
            },
          });
        }
        return Response.json({ items: [], invitations: [] });
      }),
    );

    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    try {
      await act(async () =>
        root.render(
          <QueryUserProvider value="emp-1">
            <EnterpriseAccess.Provider value={{ uid: "emp-1", admin: false }}>
              <SpaceRpcProvider spaceId={null}>
                <MemoryRouter initialEntries={["/w/messages?bot=pub-parking"]}>
                  <Messages />
                </MemoryRouter>
              </SpaceRpcProvider>
            </EnterpriseAccess.Provider>
          </QueryUserProvider>,
        ),
      );
      await vi.waitFor(async () => {
        await act(flush);
        expect(host.textContent).toContain("和行政物业与园区综合服务专员开始对话");
      });
      const log = host.querySelector('[role="log"]')!;
      expect(log.textContent).toContain("负责处理");
      expect(log.textContent).toContain("车位租赁申请");
      expect(log.textContent).not.toMatch(/parking\.lease\.submitted|skill_read|dbe0270a503b/i);
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });

  it("sanitizes PublicBotGuide read-only display while preserving raw fields in admin edit mode", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    const rawGuide = {
      description: "受理 parking.lease.submitted 园区车位申请，哈希 dbe0270a503b。",
      color: "blue",
      avatarSet: "rakazo" as const,
      responsibilities: "执行 parking.lease.submitted 审批指引与 skill_read 规则核对。",
      collaboration: "触发 visitor.pass.created 后反馈门禁结果。",
      example: "帮我申请地下车位月卡",
      revision: 2,
      canEdit: true,
    };
    try {
      await act(async () =>
        root.render(
          <PublicBotGuide
            bot="pub-parking"
            name="行政物业服务专员"
            guide={rawGuide}
            hasHistory={false}
            onChat={vi.fn()}
            onFiles={vi.fn()}
            onSave={vi.fn(async () => undefined)}
          />,
        ),
      );
      expect(host.textContent).toContain("园区车位申请");
      expect(host.textContent).not.toMatch(
        /parking\.lease\.submitted|visitor\.pass\.created|skill_read|dbe0270a503b/i,
      );

      const editBtn = [...host.querySelectorAll("button")].find((btn) =>
        btn.textContent?.includes("编辑介绍"),
      )!;
      await act(async () => editBtn.click());

      const textareas = [...host.querySelectorAll("textarea")];
      expect(textareas[0]?.value).toBe(rawGuide.responsibilities);
      expect(textareas[1]?.value).toBe(rawGuide.collaboration);
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });
});

describe("Item 1173: public and project Bot workbench rail parity", () => {
  it("keeps the public Bot workbench rail free of static duty cards and opens them in one manage dialog", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    const writes = vi.fn();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      writes(String(input));
      return Response.json({ models: [], selected: null });
    });
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={root.queryClient}>
            <QueryUserProvider value="emp-1">
              <MemoryRouter>
                <aside aria-label="工作台详情">
                  <PublicBotWorkbenchRail
                    uid="emp-1"
                    bot="pub-parking"
                    name="行政物业服务专员"
                    guide={{
                      description: "处理车位与园区行政咨询",
                      color: "#0f766e",
                      avatarSet: "rakazo",
                      responsibilities: "协助员工办理车位租赁与门禁登记",
                      collaboration: "",
                      example: "",
                      revision: 1,
                      canEdit: false,
                    }}
                    onManage={() => undefined}
                  />
                </aside>
              </MemoryRouter>
            </QueryUserProvider>
          </QueryClientProvider>,
        ),
      );
      await act(flush);
      expect(host.querySelector('[data-testid="bot-settings-button"]')?.textContent).toContain(
        "管理",
      );
      expect(host.textContent).not.toContain("岗位能帮你做什么");
      expect(host.textContent).not.toContain("对话声音");
      expect(host.textContent).not.toContain("工作人设");
      expect(host.textContent).not.toContain("长期记忆");
      expect(
        host.querySelector('[data-testid="workbench-ledger-card"]') ??
          host.querySelector('[data-testid="public-bot-history"]'),
      ).toBeTruthy();
      const meta = [...host.querySelectorAll("dt")].map((node) => node.textContent);
      expect(meta).toEqual(["模型", "企业规范", "岗位"]);
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });

  it("opens public Bot static cards inside a single manage dialog without write calls", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    const writes = vi.fn();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") writes(String(input), init.method);
      return Response.json({ models: [], selected: null });
    });
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={root.queryClient}>
            <QueryUserProvider value="emp-1">
              <MemoryRouter>
                <PublicBotManageDialog
                  uid="emp-1"
                  bot="pub-parking"
                  name="行政物业服务专员"
                  guide={{
                    description: "处理车位与园区行政咨询",
                    color: "#0f766e",
                    avatarSet: "rakazo",
                    responsibilities: "协助员工办理车位租赁与门禁登记",
                    collaboration: "",
                    example: "",
                    revision: 1,
                    canEdit: false,
                  }}
                  open
                  onOpenChange={() => undefined}
                />
              </MemoryRouter>
            </QueryUserProvider>
          </QueryClientProvider>,
        ),
      );
      await act(flush);
      expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
      expect(document.body.textContent).toContain("岗位能帮你做什么");
      const approvals = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
        (tab) => tab.textContent === "批准与变更记录",
      )!;
      await act(async () => {
        approvals.click();
        await flush();
      });
      expect(document.body.textContent).toContain(
        "助手提议建组织、改规则或申请高敏操作后的审批记录会留在这里，支持随时回滚",
      );
      expect(document.body.textContent).toContain("暂无批准或变更记录");
      expect(writes).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });

  it("keeps a non-admin public Bot rail and manage dialog open without insights context requests", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createQueryRoot(host);
    const requests: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      requests.push(url);
      if (url.includes("/insights/context")) {
        return new Response("forbidden", { status: 403 });
      }
      return Response.json({ models: [], selected: null });
    });
    function NonAdminPublicBotWorkbench() {
      const [open, setOpen] = useState(false);
      const guide = {
        description: "处理车位与园区行政咨询",
        color: "#0f766e",
        avatarSet: "rakazo" as const,
        responsibilities: "协助员工办理车位租赁与门禁登记",
        collaboration: "",
        example: "",
        revision: 1,
        canEdit: false,
      };
      return (
        <>
          <aside aria-label="工作台详情">
            <PublicBotWorkbenchRail
              uid="emp-1"
              bot="pub-parking"
              name="行政物业服务专员"
              guide={guide}
              summary="园区门禁与车位咨询"
              admin={false}
              onManage={() => setOpen(true)}
            />
          </aside>
          <PublicBotManageDialog
            uid="emp-1"
            bot="pub-parking"
            name="行政物业服务专员"
            admin={false}
            guide={guide}
            open={open}
            onOpenChange={setOpen}
          />
        </>
      );
    }
    try {
      await act(async () =>
        root.render(
          <QueryClientProvider client={root.queryClient}>
            <QueryUserProvider value="emp-1">
              <MemoryRouter>
                <NonAdminPublicBotWorkbench />
              </MemoryRouter>
            </QueryUserProvider>
          </QueryClientProvider>,
        ),
      );
      await act(flush);
      expect(requests.some((url) => url.includes("/insights/context"))).toBe(false);
      expect(host.querySelector('[data-testid="public-bot-detail-name"]')?.textContent).toBe(
        "行政物业服务专员",
      );
      expect(host.querySelector('[data-testid="bot-settings-button"]')?.textContent).toContain(
        "管理",
      );
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="bot-settings-button"]')!.click();
        await flush();
      });
      expect(requests.some((url) => url.includes("/insights/context"))).toBe(false);
      expect(document.querySelectorAll('[data-testid="bot-settings-dialog"]')).toHaveLength(1);
      expect(document.body.textContent).toContain("岗位能帮你做什么");
      expect(document.body.textContent).toContain("协助员工办理车位租赁与门禁登记");
      expect(document.body.textContent).toContain("技能与权限");
      expect(document.body.textContent).toContain("批准与变更记录");
      expect(document.body.textContent).toContain("运行与规范");
    } finally {
      await act(async () => root.unmount());
      root.queryClient.clear();
      host.remove();
    }
  });
});
