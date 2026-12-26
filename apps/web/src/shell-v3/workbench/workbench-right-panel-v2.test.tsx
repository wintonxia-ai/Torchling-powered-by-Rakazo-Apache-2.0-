// @vitest-environment jsdom
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { ChatHeader } from "../../pages/shell/chat/chat-header";
import { EnterpriseAccess } from "../enterprise-access";
import { ContextPanel } from "./insight-panels";
import { WorkbenchDetails } from "./read-only-details";
import type { Card } from "./target";
import { DeskContext } from "./target";

const keepAlive = vi.hoisted(() => {
  let active = true;
  const listeners = new Set<() => void>();
  return {
    get: () => active,
    set(next: boolean) {
      active = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
});

vi.mock("../KeepAliveHost", async (importOriginal) => {
  const React = await import("react");
  const actual = await importOriginal<typeof import("../KeepAliveHost")>();
  return {
    ...actual,
    useKeepAliveActive: () =>
      React.useSyncExternalStore(keepAlive.subscribe, keepAlive.get, keepAlive.get),
  };
});
vi.mock("@lingui/react/macro", async (original) => ({
  ...(await original()),
  Trans: ({ children }: { children: ReactNode }) => children,
}));

const workspace = {
  refreshDirectory: vi.fn(),
  activeSpaceId: "home",
  data: {
    uid: "u",
    admin: false,
    publicBots: [] as { id: string }[],
    bots: [{ id: "b", isMain: true }],
    spaces: [{ id: "home", kind: "private", name: "个人" }],
  },
};
vi.mock("../workspace-context", () => ({
  useWorkspace: () => workspace,
  useWorkspaceOptional: () => workspace,
}));
vi.mock("../Slot", () => ({ Slot: ({ children }: { children: ReactNode }) => <>{children}</> }));

const bot = {
  id: "b",
  color: "gray",
  spaceId: "home",
  threadId: "t",
  name: "实例",
  description: "受限名片",
  instructions: "起草",
  updatedAt: "2026-12-14T00:00:00Z",
  createdAt: "2026-12-14T00:00:00Z",
} as Bot;
const snapshot = {
  botId: "b",
  threadId: "t",
  messages: [{ threadId: "t", role: "user", blocks: [{ kind: "text", text: "本次内容" }] }],
  olderCursor: null,
  cursor: 1,
  run: null,
} as unknown as ThreadSnapshot;
const card = {
  mode: "private",
  spaceId: "home",
  botId: "b",
  name: "实例",
  leader: false,
  assignmentId: null,
} as Card;
const insight = {
  uid: "u",
  botId: "b",
  assignmentId: null,
  spaceId: "home",
  data: {
    conversationId: "t",
    archivedMessageIds: [],
    name: "实例",
    label: "私人主 Bot",
    owned: true,
    persona: "协助处理工作",
    roles: [],
    rules: [{ source: "企业规范", version: "第 3 版" }],
    active: [],
    excluded: 0,
    archive: [],
    goals: [],
    tasks: [],
    nodes: [],
    topics: [],
    audit: {
      source: "prepared",
      model: "auto",
      usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      planned: {
        dynamicSkills: 0,
        constraints: 0,
        history: 1,
        memory: 0,
        system: 1,
      },
    },
  },
};

let root: ReturnType<typeof createQueryRoot>, host: HTMLDivElement;

beforeEach(() => {
  keepAlive.set(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async (url: Request | string) => {
    const href = typeof url === "string" ? url : url.url;
    if (href.includes("/insights/context")) return Response.json(insight);
    if (href.includes("/modes/")) return Response.json({ mode: { value: {}, presets: [] } });
    return Response.json({ models: [], selected: null, items: [] });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createQueryRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  root.queryClient.clear();
  vi.unstubAllGlobals();
});

async function renderRail() {
  await act(async () =>
    root.render(
      <QueryUserProvider value="u">
        <MemoryRouter>
          <EnterpriseAccess.Provider value={{ uid: "u", admin: false, evolutionEnabled: true }}>
            <SpaceRpcProvider spaceId="home">
              <DeskContext.Provider
                value={{ card, spaceId: "home", uid: "u", open: vi.fn(), rpc: {} as never }}
              >
                <ChatHeader
                  embeddedActions
                  inGroup={false}
                  active={bot}
                  activeGroup={undefined}
                  activeSnapshot={null}
                  phoneCallsEnabled={false}
                  voiceReady={false}
                  inCall={false}
                  panelOpen={false}
                  onOpenNavigation={() => undefined}
                  onTogglePanel={() => undefined}
                  onCall={() => undefined}
                />
                <WorkbenchDetails
                  bot={bot}
                  read={{ botId: "b", threadId: "t", spaceId: "home", status: "ready" }}
                  snapshot={snapshot}
                  peers={[bot]}
                  openPeer={vi.fn()}
                  onProfileSaved={vi.fn()}
                  routineList={{ routines: [], loaded: true }}
                />
              </DeskContext.Provider>
            </SpaceRpcProvider>
          </EnterpriseAccess.Provider>
        </MemoryRouter>
      </QueryUserProvider>,
    ),
  );
  await act(flush);
}

it("keeps a simplified right rail, manage dialog, and conversation-only routines", async () => {
  await renderRail();
  const manage = host.querySelector<HTMLButtonElement>(
    'aside [data-testid="bot-settings-button"]',
  )!;
  expect(manage.textContent).toContain("管理");
  expect(manage.textContent).not.toContain("设置");
  expect(host.querySelector('aside [data-testid="bot-voice-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-persona-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="bot-memory-card"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="workbench-routine-create"]')).toBeNull();
  expect(host.querySelector('aside [data-testid="workbench-bot-tasks-card"]')).toBeTruthy();
  expect(host.querySelector('aside [data-testid="workbench-ledger-card"]')).toBeTruthy();
  expect(host.textContent).not.toContain("新建任务");
  expect(host.textContent).toContain("在对话里告诉我定期帮你做什么，就会出现在这里");
  expect(host.querySelector('[data-testid="routines-trigger"]')).toBeNull();
  const meta = [...host.querySelectorAll("aside dt")].map((node) => node.textContent);
  expect(meta).toEqual(["模型", "创建日期", "更新时间"]);
  expect(host.textContent).not.toContain("所在空间");
  expect(host.textContent).not.toContain("已载消息");
  expect(host.textContent).not.toContain("可见空间");

  await act(async () => {
    manage.click();
    await flush();
  });
  const dialog = document.querySelector<HTMLElement>('[data-testid="bot-settings-dialog"]')!;
  expect(dialog).toBeTruthy();
  const tabs = [...dialog.querySelectorAll('[role="tab"]')].map((node) => node.textContent);
  expect(tabs).toEqual([
    "工作人设与对话声音",
    "长期记忆",
    "技能与权限",
    "批准与变更记录",
    "运行与规范",
  ]);
  const approvals = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "批准与变更记录",
  )!;
  await act(async () => {
    approvals.click();
    await flush();
  });
  expect(document.body.textContent).toContain(
    "助手提议建组织、改规则或申请高敏操作后的审批记录会留在这里，支持随时回滚",
  );
  const runtime = [...dialog.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (tab) => tab.textContent === "运行与规范",
  )!;
  await act(async () => {
    runtime.click();
    await flush();
  });
  await vi.waitFor(() => {
    expect(document.body.textContent).toContain("当前生效企业规范版本");
  });
  expect(document.body.textContent).toContain("性格与调度策略设置");
  expect(document.body.textContent).toContain("最近一次调用简明用量");
  expect(document.body.textContent).not.toContain("第 3 层六栏要点");
  expect(document.body.textContent).not.toContain("下轮预组装");

  await act(async () => keepAlive.set(false));
  expect(document.querySelector('[data-testid="bot-settings-dialog"]')).toBeNull();
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

it("hides research cognition debug copy on the user-facing context tab", async () => {
  const client = new QueryClient();
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="u">
          <MemoryRouter>
            <SpaceRpcProvider spaceId="home">
              <ContextPanel focus={{ uid: "u", bot: "b", thread: "t" }} userFacing />
            </SpaceRpcProvider>
          </MemoryRouter>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await act(flush);
  await vi.waitFor(() => {
    expect(host.textContent).toContain("主题与上下文管理");
  });
  expect(host.textContent).not.toContain("生效认知与规范概览");
  expect(host.textContent).not.toContain("第 3 层六栏要点");
  expect(host.textContent).not.toContain("下轮预组装");
});
