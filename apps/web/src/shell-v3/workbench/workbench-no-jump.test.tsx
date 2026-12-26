// @vitest-environment jsdom
import type { Bot, ThreadSnapshot } from "@rakazo/contracts";
import { BOT_COLORS } from "@rakazo/contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryUserProvider } from "../../lib/query/query";
import { SpaceRpcProvider } from "../../lib/query/space-rpc";
import { ChatHeader } from "../../pages/shell/chat/chat-header";
import { EnterpriseAccess } from "../enterprise-access";
import { WorkbenchDetails } from "./read-only-details";
import { SpaceTasks } from "./space-tasks";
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
vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (strings: TemplateStringsArray, ...values: unknown[]) =>
      strings.reduce((text, part, index) => text + part + (values[index] ?? ""), ""),
  }),
  Trans: ({ children }: { children: unknown }) => children,
}));
vi.mock("../../components/billing/SubscriptionGate", () => ({
  useBilling: () => ({ status: null }),
}));
vi.mock("../../pages/torchling/tasks/QuickForm", () => ({
  QuickForm: ({ close, onCreated }: { close: () => void; onCreated: (id: string) => void }) => (
    <div role="dialog" aria-label="创建任务">
      <h2>创建任务</h2>
      <button type="button" onClick={close}>
        取消
      </button>
      <button type="button" onClick={() => onCreated("work-new")}>
        创建任务
      </button>
    </div>
  ),
}));
vi.mock("../../stage-a/evolution/EvolutionProposalInbox", () => ({
  EvolutionProposalInbox: () => <p>个人空间治理提案与审计只读列表</p>,
}));

const card: Card = {
  mode: "private",
  botId: "main",
  name: "私人主助手",
  label: "主 Bot",
  workspace: "私人空间",
  spaceId: "home",
  teamId: null,
  serviceSpaceId: null,
  assignmentId: null,
  leader: true,
  color: "blue",
  avatarSet: "organic",
  shape: null,
  avatarUrl: null,
  lastVisibleActivityAt: null,
  preview: "",
  unread: 0,
};

vi.mock("./use-insight", () => ({
  useInsight: () => ({
    revoked: false,
    data: {
      data: {
        spaceId: card.spaceId,
        available: true,
        total: 1,
        counts: { running: 1, mine: 0, review: 0, done: 0, blocked: 0, total: 1 },
        orders: [
          {
            ...card,
            id: "work-1",
            state: "open",
            executionState: "not_dispatched",
            title: "核对方案",
            taskNo: "T-1456",
          },
        ],
      },
    },
  }),
}));
vi.mock("../../pages/torchling/tasks/wave5/work-overview-api", () => ({
  useOverview: () => ({ data: { items: [] } }),
}));
vi.mock("../../pages/torchling/tasks/wave5/DynamicWorkCard", async (original) => ({
  ...(await original<typeof import("../../pages/torchling/tasks/wave5/DynamicWorkCard")>()),
  useDeskTranscript: () => ({ cards: [] }),
}));
vi.mock("../../pages/shell/chat/message-cards", () => ({ WorkMessageCards: () => null }));

const workspace = {
  refreshDirectory: vi.fn(),
  activeSpaceId: "home",
  data: {
    uid: "u",
    admin: false,
    publicBots: [] as { id: string }[],
    bots: [{ id: "main", isMain: true }],
    spaces: [{ id: "home", kind: "private", name: "个人" }],
  },
};
vi.mock("../workspace-context", () => ({ useWorkspace: () => workspace }));
vi.mock("../Slot", () => ({ Slot: ({ children }: { children: unknown }) => <>{children}</> }));

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="path">
      {location.pathname}
      {location.search}
    </output>
  );
}

function ComposerDraft() {
  const [draft, setDraft] = useState("未发送草稿");
  return (
    <textarea
      aria-label="聊天输入框"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
    />
  );
}

function KeepAliveSlotSim() {
  const location = useLocation();
  const active = location.pathname.startsWith("/app/");
  useEffect(() => {
    keepAlive.set(active);
  }, [active]);
  return null;
}

const bot = {
  id: "main",
  color: BOT_COLORS[0],
  spaceId: "home",
  threadId: "thread",
  name: "私人主助手",
  description: "",
  instructions: "",
  updatedAt: "2026-12-25T00:00:00Z",
  createdAt: "2026-12-14T00:00:00Z",
} as Bot;
const snapshot = {
  botId: "main",
  threadId: "thread",
  messages: [],
  olderCursor: null,
  cursor: 1,
  run: null,
} as unknown as ThreadSnapshot;

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => {
  keepAlive.set(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }));
  vi.stubGlobal("CSS", { ...window.CSS, escape: (id: string) => id });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("fetch", async () => Response.json({ models: [], selected: null }));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose();
  host.remove();
  vi.unstubAllGlobals();
});

async function mountWorkbench() {
  router = createMemoryRouter(
    [
      {
        path: "*",
        element: (
          <QueryClientProvider client={new QueryClient()}>
            <QueryUserProvider value="u">
              <EnterpriseAccess.Provider value={{ uid: "u", admin: false, evolutionEnabled: true }}>
                <SpaceRpcProvider spaceId="home">
                  <DeskContext.Provider
                    value={{ card, spaceId: "home", uid: "u", open: vi.fn(), rpc: {} as never }}
                  >
                    <KeepAliveSlotSim />
                    <LocationProbe />
                    <ComposerDraft />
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
                    <SpaceTasks uid="u" card={card} />
                    <WorkbenchDetails
                      bot={bot}
                      read={{ botId: "main", threadId: "thread", spaceId: "home", status: "ready" }}
                      snapshot={snapshot}
                      peers={[bot]}
                      openPeer={vi.fn()}
                      onProfileSaved={vi.fn()}
                    />
                  </DeskContext.Provider>
                </SpaceRpcProvider>
              </EnterpriseAccess.Provider>
            </QueryUserProvider>
          </QueryClientProvider>
        ),
      },
    ],
    { initialEntries: ["/app/main?spaceId=home"] },
  );
  await act(async () => root.render(<RouterProvider router={router} />));
}

function path() {
  return host.querySelector('[data-testid="path"]')!.textContent;
}
function draft() {
  return host.querySelector<HTMLTextAreaElement>('textarea[aria-label="聊天输入框"]')!;
}
function leftoverPortals() {
  return [
    ...document.body.querySelectorAll(
      '[role="dialog"], [data-slot="sheet-overlay"], [data-slot="sheet-content"]',
    ),
  ];
}
function manageButton() {
  return host.querySelector<HTMLButtonElement>('[data-testid="bot-settings-button"]');
}
async function openApprovals() {
  await act(async () => manageButton()!.click());
  const tab = [...document.body.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (item) => item.textContent === "批准与变更记录",
  )!;
  await act(async () => tab.click());
}

it("opens in-place task create from the left-bottom plus and keeps the chat draft after cancel or submit", async () => {
  await mountWorkbench();
  expect(path()).toBe("/app/main?spaceId=home");
  const plus = host.querySelector<HTMLButtonElement>('button[aria-label="在当前空间新建任务"]')!;
  expect(plus).toBeTruthy();
  expect(host.querySelector('a[href*="mode=create"]')).toBeNull();
  await act(async () => plus.click());
  expect(document.body.textContent).toContain("创建任务");
  expect(path()).toBe("/app/main?spaceId=home");
  await act(async () =>
    [...document.body.querySelectorAll("button")]
      .find((button) => button.textContent === "取消")!
      .click(),
  );
  expect(document.body.querySelector('[role="dialog"][aria-label="创建任务"]')).toBeNull();
  expect(path()).toBe("/app/main?spaceId=home");
  expect(draft().value).toBe("未发送草稿");
  await act(async () => plus.click());
  await act(async () =>
    [...document.body.querySelectorAll("button")]
      .find((button) => button.textContent === "创建任务")!
      .click(),
  );
  expect(path()).toBe("/app/main?spaceId=home");
  expect(draft().value).toBe("未发送草稿");
});

it("keeps the unlabeled governance clipboard off the chat header and opens approvals in the manage dialog", async () => {
  await mountWorkbench();
  expect(
    host.querySelector('[data-testid="chat-header"] a[aria-label="治理提案与审计记录"]'),
  ).toBeNull();
  expect(
    host.querySelector('[data-testid="chat-header"] a[href*="/w/org/ai-workflow"]'),
  ).toBeNull();
  expect(host.querySelector('[data-testid="personal-governance-entry"]')).toBeNull();
  expect(manageButton()?.textContent).toContain("管理");
  await openApprovals();
  expect(path()).toBe("/app/main?spaceId=home");
  expect(document.body.textContent).toContain("批准与变更记录");
  expect(document.body.textContent).toContain("个人空间治理提案与审计只读列表");
  expect(
    [...document.body.querySelectorAll("a")].find((link) =>
      link.textContent?.includes("前往完整页"),
    ),
  ).toBeUndefined();
  expect(draft().value).toBe("未发送草稿");
});

it("closes manage dialog and QuickForm portals when the KeepAlive slot hides", async () => {
  await mountWorkbench();
  const plus = host.querySelector<HTMLButtonElement>('button[aria-label="在当前空间新建任务"]')!;
  const details = host.querySelector<HTMLButtonElement>('button[aria-label="打开工作台详情"]');
  await act(async () => plus.click());
  await openApprovals();
  if (details) await act(async () => details.click());
  expect(document.body.querySelector('[role="dialog"][aria-label="创建任务"]')).toBeTruthy();
  expect(document.body.textContent).toContain("个人空间治理提案与审计只读列表");
  expect(leftoverPortals().length).toBeGreaterThan(0);
  await act(async () => keepAlive.set(false));
  expect(document.body.querySelector('[role="dialog"][aria-label="创建任务"]')).toBeNull();
  expect(document.body.textContent).not.toContain("个人空间治理提案与审计只读列表");
  expect(document.querySelector('[data-testid="bot-settings-dialog"]')).toBeNull();
  expect(leftoverPortals()).toHaveLength(0);

  await act(async () => keepAlive.set(true));
  await act(async () => plus.click());
  await openApprovals();
  expect(leftoverPortals().length).toBeGreaterThan(0);
  await act(async () =>
    [...document.body.querySelectorAll("button")]
      .find((button) => button.textContent === "完成")!
      .click(),
  );
  await act(async () =>
    [...document.body.querySelectorAll("button")]
      .find((button) => button.textContent === "取消")!
      .click(),
  );
  expect(document.body.querySelector('[role="dialog"][aria-label="创建任务"]')).toBeNull();
  expect(document.body.textContent).not.toContain("个人空间治理提案与审计只读列表");
  expect(path()).toBe("/app/main?spaceId=home");
  expect(draft().value).toBe("未发送草稿");
});
