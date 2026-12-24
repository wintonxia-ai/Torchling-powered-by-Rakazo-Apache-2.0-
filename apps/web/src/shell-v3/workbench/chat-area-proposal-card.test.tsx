// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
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

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const calls: string[] = [];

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
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.includes("/api/v1/torchling/stage-a/evolution-proposals/history"))
      return Response.json({
        scopeKind: "personal_home",
        serverNow: pending.serverNow,
        teamId: null,
        total: 0,
        items: [],
        nextCursor: null,
      });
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

it("lets a regular member fetch and render a pending create_ai_org card on the personal home Bot", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const active = {
    id: "main",
    name: "示例助手",
    threadId: "thread",
    color: BOT_COLORS[0],
    spaceId: "home",
  };
  const props = {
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
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <QueryUserProvider value="member">
          <EnterpriseAccess.Provider
            value={{ uid: "member", admin: false, evolutionEnabled: true }}
          >
            <MemoryRouter initialEntries={["/w/workbench"]}>
              <WorkbenchChatArea {...props} embedded />
            </MemoryRouter>
          </EnterpriseAccess.Provider>
        </QueryUserProvider>
      </QueryClientProvider>,
    ),
  );
  await vi.waitFor(async () => {
    await act(flush);
    expect(calls.some((url) => url.includes("/api/v1/torchling/stage-a/evolution-proposals"))).toBe(
      true,
    );
    expect(host.querySelector('[data-proposal="create_ai_org"]')).toBeTruthy();
  });
  expect(host.textContent).toContain("新建 AI 组织：网站设计中心");
});
