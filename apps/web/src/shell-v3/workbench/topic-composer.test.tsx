// @vitest-environment jsdom
import { BOT_COLORS } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { act, Suspense } from "react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPageSession } from "../../lib/pages/pages";
import { createQueryRoot } from "../../lib/query/query-root.test-support";
import { TorchlingHome } from "../../pages/torchling/Home";
import { WorkbenchChatArea } from "./chat-area";
import type { Card } from "./target";
import { DeskContext } from "./target";
import { useWorkbenchComposer } from "./use-workbench-composer";
import type { WorkbenchController } from "./use-workbench-controller";

const employee = "employee";
const personal = { id: "personal", kind: "private", name: "私人空间" };
const organization = { id: "evolution", kind: "ai-organization", name: "进化组织" };
const main = {
  id: "assistant",
  name: "主助手",
  spaceId: personal.id,
  threadId: "home",
  color: BOT_COLORS[0],
};
const officer = { ...main, id: "officer", name: "进化官", spaceId: organization.id };
const seat = {
  mode: "organization",
  botId: officer.id,
  teamId: "team",
  spaceId: organization.id,
  assignmentId: null as string | null,
};
const send = vi.fn();
const get = vi.fn(({ botId, threadId }: { botId: string; threadId?: string }) => ({
  botId,
  threadId: threadId ?? "home",
  messages: [],
  archivedAt: null as string | null,
}));
const rpc = {
  threads: {
    get,
    send,
    create: vi.fn(async () => ({ id: "topic", title: "新会话" })),
    list: vi.fn(async () => ({ items: [] })),
  },
  aiConsent: { status: async () => ({ scope: "space", version: "1", recipients: [] }) },
};
const unavailable = /当前工作台无法打开该会话|正在核对指定 Bot 的会话|会话核对超时/;
let host: HTMLDivElement;
let root: ReturnType<typeof createQueryRoot>;
let roster: {
  uid: string;
  organizations: { teamId: string; spaceId: string; bots: (typeof seat)[] }[];
};

vi.mock("../workspace-context", () => ({
  useWorkspace: () => {
    const [params] = useSearchParams();
    return {
      route: "workbench",
      activeSpaceId: params.get("spaceId") ?? personal.id,
      data: {
        uid: employee,
        spaces: [personal, organization],
        bots: [main],
        publicBots: [{ id: "public" }],
      },
    };
  },
  useArtifactActivity: () => null,
}));
vi.mock("../../pages/Shell", () => ({ ShellPage: () => <Chat /> }));
vi.mock("../../pages/shell/chat/use-message-jump", () => ({ useMessageJump: () => ({}) }));
vi.mock("../../pages/shell/composer/use-composer-mentions", () => ({
  useComposerMentions: () => ({ composerMentionTargets: [] }),
}));
vi.mock("../../pages/shell/computers/use-computer", () => ({ useComputerControls: () => ({}) }));
vi.mock("../../pages/shell/use-right-panel", () => ({ useRightPanelRestore: () => {} }));
vi.mock("../../pages/shell/use-routine-list", () => ({ useRoutineList: () => ({}) }));
vi.mock("../../pages/shell/use-shell-ready-marks", () => ({ useShellReadyMarks: () => {} }));
vi.mock("../../pages/shell/chat/transcript", () => ({ Transcript: () => null }));
vi.mock("../../pages/shell/chat/chat-header", () => ({ ChatHeader: () => null }));
vi.mock("../../pages/torchling/goals/GoalPrompt", () => ({ GoalPrompt: () => null }));
vi.mock("../../stage-a/evolution/EvolutionProposalInbox", () => ({
  EvolutionProposalInbox: () => null,
}));
vi.mock("./use-insight", () => ({ useInsight: () => ({}) }));
vi.mock("../../pages/shell/composer/chat-composer-area", () => ({
  ChatComposerArea: ({ composer }: Pick<WorkbenchController, "composer">) => (
    <button
      type="button"
      data-testid="send"
      onClick={() => void composer.sendMessage("hello", [], "nonce")}
    >
      发送
    </button>
  ),
}));

function Chat() {
  const { botId } = useParams();
  const card = (
    botId === officer.id ? seat : { mode: "private", botId: main.id, spaceId: personal.id }
  ) as Card;
  const { pathname, search } = useLocation();
  return (
    <DeskContext.Provider
      value={{ uid: employee, spaceId: card.spaceId, card, rpc: rpc as never, open: vi.fn() }}
    >
      <output>
        {pathname}
        {search}
      </output>
      <ChatBody />
    </DeskContext.Provider>
  );
}

function ChatBody() {
  const { botId, threadId } = useParams();
  const active = botId === officer.id ? officer : main;
  const snapshot = get({ botId: active.id, threadId });
  const state = {
    rpc,
    userId: employee,
    navigate: useNavigate(),
    bots: [active],
    spaces: [personal, organization],
    groups: [],
    archivedBots: [],
    archivedGroups: [],
    initialBotsLoaded: true,
    thread: { messageScroll: { current: null }, updateSnapshot: vi.fn() },
    bootstrapMe: { userId: employee, spaceId: active.spaceId },
    refreshBots: async () => {},
    active,
    inGroup: false,
    routeThreadId: threadId,
    activeThreadId: threadId ?? active.threadId,
    threadRead: { status: "ready", botId: active.id, threadId, spaceId: active.spaceId },
    pages: { session: createPageSession() },
    read: { clearReadBoundary: vi.fn() },
    computerState: { computerRef: { current: null } },
    focusComposer: vi.fn(),
    agentSkills: [],
    chatPreferences: {},
  };
  const sync = {
    snapshot,
    routeThreadId: threadId,
    botsRef: { current: [active] },
    rightPanel: {},
    searchParams: new URLSearchParams(),
    activeBotId: { current: active.id },
    activeGroupId: { current: undefined },
    refreshThreadRef: { current: async () => snapshot },
    terminalRunReceipts: { current: new Set() },
  };
  const editor = useWorkbenchComposer({ state, sync } as never, { state, sync } as never);
  return (
    <WorkbenchChatArea
      {...({ ...state, ...editor.state } as unknown as WorkbenchController)}
      embedded
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  get.mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  roster = {
    uid: employee,
    organizations: [{ teamId: "team", spaceId: organization.id, bots: [seat] }],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(roster)),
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

async function open(path: string) {
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <Suspense>
          <Routes>
            {[
              "/app/:botId",
              "/app/:botId/chats/:threadId",
              "/w/workbench/:botId?",
              "/w/workbench/:botId/chats/:threadId",
            ].map((route) => (
              <Route key={route} path={route} element={<TorchlingHome />} />
            ))}
          </Routes>
        </Suspense>
      </MemoryRouter>,
    ),
  );
}
async function sendTopic(botId: string) {
  expect(host.textContent).not.toMatch(unavailable);
  const button = host.querySelector<HTMLButtonElement>('[data-testid="send"]');
  expect(button).toBeTruthy();
  await act(async () => button?.click());
  expect(send).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ botId, threadId: "topic", text: "hello" }),
  );
}

it.each([
  ["/app/assistant", main.id, "/app/assistant/chats/topic"],
  ["/w/workbench", main.id, "/w/workbench/assistant/chats/topic?spaceId=personal"],
  [
    "/app/officer?spaceId=evolution",
    officer.id,
    "/w/workbench/officer/chats/topic?spaceId=evolution",
  ],
])(
  "creates and sends to the selected topic immediately from %s",
  async (path, botId, destination) => {
    await open(path);
    expect(host.querySelector('[data-testid="send"]')).toBeTruthy();
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-create"]')?.click(),
    );
    expect(host.querySelector("output")?.textContent).toBe(destination);
    await sendTopic(botId);
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="thread-tab-home"]')?.click(),
    );
    expect(host.querySelector("output")?.textContent).not.toContain("/chats/");
    expect(host.textContent).not.toMatch(unavailable);
  },
);

it.each([
  { botId: "other", threadId: "topic", archivedAt: null },
  { botId: main.id, threadId: "home", archivedAt: null },
  { botId: main.id, threadId: "topic", archivedAt: "2026-01-01T00:00:00Z" },
])("does not mount the composer for an invalid or archived snapshot %j", async (invalid) => {
  get.mockReturnValue({ ...invalid, messages: [] });
  await open("/app/assistant/chats/topic");
  expect(host.querySelector("output")?.textContent).toBe("/app/assistant/chats/topic");
  expect(host.querySelector('[data-testid="send"]')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("resolves a bare organization deep link only from a freshly verified owned seat", async () => {
  await open("/app/officer/chats/topic");
  await vi.waitFor(async () => {
    await act(flush);
    expect(host.querySelector("output")?.textContent).toBe(
      "/app/officer/chats/topic?spaceId=evolution",
    );
  });
  await sendTopic(officer.id);
});

it.each(["other-account", "delegated", "missing", "public"])(
  "denies %s as an owned seat",
  async (reason) => {
    if (reason === "other-account") roster.uid = "other";
    if (reason === "delegated")
      roster.organizations[0]!.bots = [{ ...seat, assignmentId: "mandate" }];
    if (reason === "missing") roster.organizations = [];
    await open(`/app/${reason === "public" ? "public" : "officer"}/chats/topic`);
    await vi.waitFor(async () => {
      await act(flush);
      expect(host.textContent).toContain("当前工作台无法打开该会话");
    });
    expect(host.querySelector('[data-testid="send"]')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  },
);
